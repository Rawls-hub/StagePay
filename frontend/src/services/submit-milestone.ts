import {
  StrKey,
  nativeToScVal,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";

import { hexToBytes32, isBytes32Hex } from "@/lib/bytes32";
import { U32_MAX } from "@/lib/contract-rules";
import { getStellarConfig } from "@/lib/stellar-config";
import type { Agreement, AgreementId, Bytes32, Milestone } from "@/types/agreement";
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

export type MilestoneActionAgreement = Pick<Agreement, "status" | "freelancer">;
export type SubmissionMilestone = Pick<Milestone, "status" | "deadline">;

export type SubmitMilestoneInput = {
  id: AgreementId;
  index: number;
  submissionHash: Bytes32;
};

export type SubmitMilestoneOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type SubmitMilestoneResult = TransactionResult;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class SubmitMilestoneValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "SubmitMilestoneValidationError";
    this.field = field;
  }
}

// ---------------------------------------------------------------------------
// Eligibility and validation
// ---------------------------------------------------------------------------

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * The freelancer may submit a Pending or RevisionRequested milestone while the
 * agreement is Active and the milestone deadline has not passed.
 */
export function isSubmitMilestoneEligible(
  agreement: MilestoneActionAgreement,
  milestone: SubmissionMilestone,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
  currentTimeSeconds: number = nowSeconds(),
): boolean {
  return (
    agreement.status === "Active" &&
    (milestone.status === "Pending" ||
      milestone.status === "RevisionRequested") &&
    wallet.isConnected &&
    wallet.isTestnet &&
    typeof wallet.address === "string" &&
    wallet.address === agreement.freelancer &&
    currentTimeSeconds <= Number(milestone.deadline)
  );
}

function validateMilestoneIndex(index: unknown): number {
  if (
    typeof index !== "number" ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > U32_MAX
  ) {
    throw new SubmitMilestoneValidationError(
      "Milestone index must be an unsigned 32-bit integer.",
      "index",
    );
  }
  return index;
}

export function validateSubmitMilestoneInput(
  rawId: string,
  rawIndex: number,
  rawHash: string,
  wallet: ConnectedWallet,
  agreement: MilestoneActionAgreement,
  milestone: SubmissionMilestone,
  currentTimeSeconds: number = nowSeconds(),
): SubmitMilestoneInput {
  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    throw new SubmitMilestoneValidationError(
      error instanceof Error ? error.message : "Agreement ID is invalid.",
      "agreementId",
    );
  }

  const index = validateMilestoneIndex(rawIndex);

  if (
    !wallet ||
    typeof wallet.address !== "string" ||
    !StrKey.isValidEd25519PublicKey(wallet.address)
  ) {
    throw new SubmitMilestoneValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new SubmitMilestoneValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new SubmitMilestoneValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  if (agreement.status !== "Active") {
    throw new SubmitMilestoneValidationError(
      "Only an Active agreement accepts milestone submissions.",
      "status",
    );
  }

  if (wallet.address !== agreement.freelancer) {
    throw new SubmitMilestoneValidationError(
      "The connected wallet address must match the freelancer address.",
      "wallet",
    );
  }

  if (
    milestone.status !== "Pending" &&
    milestone.status !== "RevisionRequested"
  ) {
    throw new SubmitMilestoneValidationError(
      "This milestone cannot be submitted in its current state.",
      "status",
    );
  }

  if (currentTimeSeconds > Number(milestone.deadline)) {
    throw new SubmitMilestoneValidationError(
      "The milestone deadline has passed.",
      "deadline",
    );
  }

  if (!isBytes32Hex(rawHash)) {
    throw new SubmitMilestoneValidationError(
      "Submission hash must be exactly 64 hexadecimal characters.",
      "submissionHash",
    );
  }

  return { id, index, submissionHash: rawHash.toLowerCase() };
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

/** Encode the exact `submit_milestone(id: u64, index: u32, hash: BytesN<32>)` arguments. */
export function encodeSubmitMilestoneArgs(
  id: AgreementId,
  index: number,
  submissionHash: Bytes32,
): xdr.ScVal[] {
  const parsedId = parseAgreementId(id);
  const parsedIndex = validateMilestoneIndex(index);
  if (!isBytes32Hex(submissionHash)) {
    throw new SubmitMilestoneValidationError(
      "Submission hash must be exactly 64 hexadecimal characters.",
      "submissionHash",
    );
  }
  return [
    nativeToScVal(BigInt(parsedId), { type: "u64" }),
    nativeToScVal(parsedIndex, { type: "u32" }),
    nativeToScVal(hexToBytes32(submissionHash), { type: "bytes" }),
  ];
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export async function submitMilestone(
  rawId: string,
  rawIndex: number,
  rawHash: string,
  wallet: ConnectedWallet,
  agreement: MilestoneActionAgreement,
  milestone: SubmissionMilestone,
  options: SubmitMilestoneOptions = {},
): Promise<SubmitMilestoneResult> {
  const input = validateSubmitMilestoneInput(
    rawId,
    rawIndex,
    rawHash,
    wallet,
    agreement,
    milestone,
  );
  const args = encodeSubmitMilestoneArgs(
    input.id,
    input.index,
    input.submissionHash,
  );

  return submitContractCall({
    functionName: "submit_milestone",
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
