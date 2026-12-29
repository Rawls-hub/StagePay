import {
  StrKey,
  nativeToScVal,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";

import { hexToBytes32, isBytes32Hex } from "@/lib/bytes32";
import {
  MAX_REVISIONS,
  REVIEW_PERIOD_SECONDS,
  U32_MAX,
} from "@/lib/contract-rules";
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

export type RevisionAgreement = Pick<Agreement, "status" | "client">;
export type RevisionMilestone = Pick<
  Milestone,
  "status" | "submittedAt" | "revisionCount"
>;

export type RequestRevisionInput = {
  id: AgreementId;
  index: number;
  feedbackHash: Bytes32;
};

export type RequestRevisionOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type RequestRevisionResult = TransactionResult;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class RequestRevisionValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "RequestRevisionValidationError";
    this.field = field;
  }
}

// ---------------------------------------------------------------------------
// Eligibility and validation
// ---------------------------------------------------------------------------

export function reviewDeadlineSeconds(
  milestone: Pick<RevisionMilestone, "submittedAt">,
): number {
  return Number(milestone.submittedAt) + REVIEW_PERIOD_SECONDS;
}

/**
 * The client may request a revision on a Submitted milestone while the
 * agreement is Active, before the review period ends and below the revision
 * limit.
 */
export function isRequestRevisionEligible(
  agreement: RevisionAgreement,
  milestone: RevisionMilestone,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
  currentTimeSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  return (
    agreement.status === "Active" &&
    milestone.status === "Submitted" &&
    milestone.revisionCount < MAX_REVISIONS &&
    wallet.isConnected &&
    wallet.isTestnet &&
    typeof wallet.address === "string" &&
    wallet.address === agreement.client &&
    currentTimeSeconds < reviewDeadlineSeconds(milestone)
  );
}

function validateMilestoneIndex(index: unknown): number {
  if (
    typeof index !== "number" ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > U32_MAX
  ) {
    throw new RequestRevisionValidationError(
      "Milestone index must be an unsigned 32-bit integer.",
      "index",
    );
  }
  return index;
}

export function validateRequestRevisionInput(
  rawId: string,
  rawIndex: number,
  rawHash: string,
  wallet: ConnectedWallet,
  agreement: RevisionAgreement,
  milestone: RevisionMilestone,
  currentTimeSeconds: number = Math.floor(Date.now() / 1000),
): RequestRevisionInput {
  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    throw new RequestRevisionValidationError(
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
    throw new RequestRevisionValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new RequestRevisionValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new RequestRevisionValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  if (agreement.status !== "Active") {
    throw new RequestRevisionValidationError(
      "Only an Active agreement allows revision requests.",
      "status",
    );
  }

  if (wallet.address !== agreement.client) {
    throw new RequestRevisionValidationError(
      "The connected wallet address must match the client address.",
      "wallet",
    );
  }

  if (milestone.status !== "Submitted") {
    throw new RequestRevisionValidationError(
      "Revisions can only be requested for a Submitted milestone.",
      "status",
    );
  }

  if (currentTimeSeconds >= reviewDeadlineSeconds(milestone)) {
    throw new RequestRevisionValidationError(
      "The review period for this milestone has ended.",
      "reviewDeadline",
    );
  }

  if (milestone.revisionCount >= MAX_REVISIONS) {
    throw new RequestRevisionValidationError(
      "This milestone has reached the maximum number of revisions.",
      "revisions",
    );
  }

  if (!isBytes32Hex(rawHash)) {
    throw new RequestRevisionValidationError(
      "Feedback hash must be exactly 64 hexadecimal characters.",
      "feedbackHash",
    );
  }

  return { id, index, feedbackHash: rawHash.toLowerCase() };
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

/** Encode the exact `request_revision(id: u64, index: u32, feedback_hash: BytesN<32>)` arguments. */
export function encodeRequestRevisionArgs(
  id: AgreementId,
  index: number,
  feedbackHash: Bytes32,
): xdr.ScVal[] {
  const parsedId = parseAgreementId(id);
  const parsedIndex = validateMilestoneIndex(index);
  if (!isBytes32Hex(feedbackHash)) {
    throw new RequestRevisionValidationError(
      "Feedback hash must be exactly 64 hexadecimal characters.",
      "feedbackHash",
    );
  }
  return [
    nativeToScVal(BigInt(parsedId), { type: "u64" }),
    nativeToScVal(parsedIndex, { type: "u32" }),
    nativeToScVal(hexToBytes32(feedbackHash), { type: "bytes" }),
  ];
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export async function requestRevision(
  rawId: string,
  rawIndex: number,
  rawHash: string,
  wallet: ConnectedWallet,
  agreement: RevisionAgreement,
  milestone: RevisionMilestone,
  options: RequestRevisionOptions = {},
): Promise<RequestRevisionResult> {
  const input = validateRequestRevisionInput(
    rawId,
    rawIndex,
    rawHash,
    wallet,
    agreement,
    milestone,
  );
  const args = encodeRequestRevisionArgs(
    input.id,
    input.index,
    input.feedbackHash,
  );

  return submitContractCall({
    functionName: "request_revision",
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
