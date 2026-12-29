import { StrKey, nativeToScVal, xdr, type rpc } from "@stellar/stellar-sdk";

import { getStellarConfig } from "@/lib/stellar-config";
import type { Agreement, AgreementId, Amount } from "@/types/agreement";
import type { WalletState } from "@/types/wallet";

import {
  InvalidAgreementIdError,
  parseAgreementId,
} from "./agreements";
import {
  submitContractCall,
  type ConnectedWallet,
  type FreighterSignTransaction,
  type TransactionResult,
} from "./transactions";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type FundingAgreement = Pick<
  Agreement,
  "status" | "client" | "totalAmount" | "totalDeposited"
>;

export type FundingSummary = {
  totalAmount: Amount;
  depositedAmount: Amount;
  remainingAmount: Amount;
};

export type FundAgreementInput = {
  id: AgreementId;
  amount: Amount;
};

export type FundAgreementOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type FundAgreementResult = TransactionResult;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class FundAgreementValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "FundAgreementValidationError";
    this.field = field;
  }
}

// ---------------------------------------------------------------------------
// Eligibility, summary and validation
// ---------------------------------------------------------------------------

const I128_MAX = BigInt("170141183460469231731687303715884105727");

/**
 * Funding is available only for an Accepted or Active agreement, for the
 * stored client, with a connected Testnet wallet. The contract enforces
 * authorization and state on-chain.
 */
export function isFundAgreementEligible(
  agreement: Pick<Agreement, "status" | "client">,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
): boolean {
  return (
    (agreement.status === "Accepted" || agreement.status === "Active") &&
    wallet.isConnected &&
    wallet.isTestnet &&
    typeof wallet.address === "string" &&
    wallet.address === agreement.client
  );
}

/** Calculate total, deposited and remaining stroops from agreement fields. */
export function getFundingSummary(
  agreement: Pick<Agreement, "totalAmount" | "totalDeposited">,
): FundingSummary {
  const total = BigInt(agreement.totalAmount);
  const deposited = BigInt(agreement.totalDeposited);
  const remaining = total > deposited ? total - deposited : BigInt(0);

  return {
    totalAmount: total.toString(),
    depositedAmount: deposited.toString(),
    remainingAmount: remaining.toString(),
  };
}

function parseStroopAmount(value: unknown): Amount {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new FundAgreementValidationError(
      "Funding amount must be a positive stroop amount.",
      "amount",
    );
  }
  const amount = BigInt(value);
  if (amount <= BigInt(0)) {
    throw new FundAgreementValidationError(
      "Funding amount must be greater than zero.",
      "amount",
    );
  }
  if (amount > I128_MAX) {
    throw new FundAgreementValidationError(
      "Funding amount is too large.",
      "amount",
    );
  }
  return amount.toString();
}

export function validateFundAgreementInput(
  rawId: string,
  rawAmount: string,
  wallet: ConnectedWallet,
  agreement: FundingAgreement,
): FundAgreementInput {
  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    throw new FundAgreementValidationError(
      error instanceof Error ? error.message : "Agreement ID is invalid.",
      "agreementId",
    );
  }

  if (
    !wallet ||
    typeof wallet.address !== "string" ||
    !StrKey.isValidEd25519PublicKey(wallet.address)
  ) {
    throw new FundAgreementValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new FundAgreementValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new FundAgreementValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  if (agreement.status !== "Accepted" && agreement.status !== "Active") {
    throw new FundAgreementValidationError(
      "Only an Accepted or Active agreement can receive funds.",
      "status",
    );
  }

  if (wallet.address !== agreement.client) {
    throw new FundAgreementValidationError(
      "The connected wallet address must match the client address.",
      "wallet",
    );
  }

  let amount: Amount;
  try {
    amount = parseStroopAmount(rawAmount);
  } catch (error) {
    if (error instanceof FundAgreementValidationError) {
      throw error;
    }
    throw new FundAgreementValidationError(
      "Funding amount must be a positive stroop amount.",
      "amount",
    );
  }

  let summary: FundingSummary;
  try {
    summary = getFundingSummary(agreement);
  } catch {
    throw new FundAgreementValidationError(
      "Agreement amounts could not be read.",
      "agreement",
    );
  }

  if (BigInt(amount) > BigInt(summary.remainingAmount)) {
    throw new FundAgreementValidationError(
      "Funding amount exceeds the remaining balance.",
      "amount",
    );
  }

  return { id, amount };
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

/** Encode the exact `fund(id: u64, amount: i128)` arguments. */
export function encodeFundAgreementArgs(
  id: AgreementId,
  amount: Amount,
): xdr.ScVal[] {
  const parsedId = parseAgreementId(id);
  const parsedAmount = parseStroopAmount(amount);
  return [
    nativeToScVal(BigInt(parsedId), { type: "u64" }),
    nativeToScVal(BigInt(parsedAmount), { type: "i128" }),
  ];
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export async function fundAgreement(
  rawId: string,
  rawAmount: string,
  wallet: ConnectedWallet,
  agreement: FundingAgreement,
  options: FundAgreementOptions = {},
): Promise<FundAgreementResult> {
  const input = validateFundAgreementInput(
    rawId,
    rawAmount,
    wallet,
    agreement,
  );
  const args = encodeFundAgreementArgs(input.id, input.amount);

  return submitContractCall({
    functionName: "fund",
    args,
    wallet,
    server: options.server,
    signTransaction: options.signTransaction,
    pollTimeoutMs: options.pollTimeoutMs,
    pollIntervalMs: options.pollIntervalMs,
    now: options.now,
    sleep: options.sleep,
  });
}
