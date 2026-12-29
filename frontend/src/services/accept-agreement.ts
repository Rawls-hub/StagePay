import { StrKey, nativeToScVal, xdr, type rpc } from "@stellar/stellar-sdk";

import { getStellarConfig } from "@/lib/stellar-config";
import type { Agreement, AgreementId } from "@/types/agreement";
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

export type AcceptAgreementOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type AcceptAgreementResult = TransactionResult;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class AcceptAgreementValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "AcceptAgreementValidationError";
    this.field = field;
  }
}

// ---------------------------------------------------------------------------
// Eligibility and validation
// ---------------------------------------------------------------------------

/**
 * The Accept action is available only when the agreement is Created, the
 * connected wallet is on Stellar Testnet, and the wallet is the stored
 * freelancer. The contract enforces authorization on-chain.
 */
export function isAcceptAgreementEligible(
  agreement: Pick<Agreement, "status" | "freelancer">,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
): boolean {
  return (
    agreement.status === "Created" &&
    wallet.isConnected &&
    wallet.isTestnet &&
    typeof wallet.address === "string" &&
    wallet.address === agreement.freelancer
  );
}

export function validateAcceptAgreementInput(
  rawId: string,
  wallet: ConnectedWallet,
): AgreementId {
  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    throw new AcceptAgreementValidationError(
      error instanceof Error
        ? error.message
        : "Agreement ID is invalid.",
      "agreementId",
    );
  }

  if (
    !wallet ||
    typeof wallet.address !== "string" ||
    !StrKey.isValidEd25519PublicKey(wallet.address)
  ) {
    throw new AcceptAgreementValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new AcceptAgreementValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new AcceptAgreementValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  return id;
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

/** Encode the single `id: u64` argument for `accept_agreement`. */
export function encodeAcceptAgreementArgs(id: AgreementId): xdr.ScVal[] {
  const parsedId = parseAgreementId(id);
  return [nativeToScVal(BigInt(parsedId), { type: "u64" })];
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export async function acceptAgreement(
  rawId: string,
  wallet: ConnectedWallet,
  options: AcceptAgreementOptions = {},
): Promise<AcceptAgreementResult> {
  const id = validateAcceptAgreementInput(rawId, wallet);
  const args = encodeAcceptAgreementArgs(id);

  return submitContractCall({
    functionName: "accept_agreement",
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
