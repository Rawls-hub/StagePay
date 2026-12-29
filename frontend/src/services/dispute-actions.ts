import {
  StrKey,
  nativeToScVal,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";

import { hexToBytes32, isBytes32Hex } from "@/lib/bytes32";
import { U32_MAX } from "@/lib/contract-rules";
import { getStellarConfig } from "@/lib/stellar-config";
import type {
  Agreement,
  AgreementId,
  DisputeOutcome,
  Milestone,
} from "@/types/agreement";
import type { WalletState } from "@/types/wallet";

import {
  InvalidAgreementIdError,
  parseAgreementId,
} from "./agreements";
import { reviewDeadlineSeconds } from "./request-revision";
import {
  submitContractCall,
  type ConnectedWallet,
  type FreighterSignTransaction,
  type TransactionResult,
} from "./transactions";

export type OpenDisputeAgreement = Pick<Agreement, "status" | "client" | "freelancer">;
export type OpenDisputeMilestone = Pick<Milestone, "status" | "submittedAt">;
export type ResolveDisputeAgreement = Pick<Agreement, "status" | "resolver">;
export type ResolveDisputeMilestone = Pick<Milestone, "status" | "amount">;

export type DisputeActionOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export class DisputeActionValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "DisputeActionValidationError";
    this.field = field;
  }
}

function validateIndex(rawIndex: number): number {
  if (
    typeof rawIndex !== "number" ||
    !Number.isInteger(rawIndex) ||
    rawIndex < 0 ||
    rawIndex > U32_MAX
  ) {
    throw new DisputeActionValidationError(
      "Milestone index must be an unsigned 32-bit integer.",
      "index",
    );
  }
  return rawIndex;
}

function validateWalletAndNetwork(wallet: ConnectedWallet): string {
  if (
    !wallet ||
    typeof wallet.address !== "string" ||
    !StrKey.isValidEd25519PublicKey(wallet.address)
  ) {
    throw new DisputeActionValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }
  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new DisputeActionValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }
  if (wallet.networkPassphrase !== configPassphrase) {
    throw new DisputeActionValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }
  return wallet.address;
}

function validateId(rawId: string): AgreementId {
  try {
    return parseAgreementId(rawId);
  } catch (error) {
    throw new DisputeActionValidationError(
      error instanceof Error ? error.message : "Agreement ID is invalid.",
      "agreementId",
    );
  }
}

/** Either party may open one dispute on a Submitted milestone before its review deadline. */
export function isOpenDisputeEligible(
  agreement: OpenDisputeAgreement,
  milestone: OpenDisputeMilestone,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
  currentTimeSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  return (
    agreement.status === "Active" &&
    milestone.status === "Submitted" &&
    wallet.isConnected &&
    wallet.isTestnet &&
    typeof wallet.address === "string" &&
    (wallet.address === agreement.client ||
      wallet.address === agreement.freelancer) &&
    currentTimeSeconds < reviewDeadlineSeconds(milestone)
  );
}

/** Only the stored resolver may resolve an open dispute. */
export function isResolveDisputeEligible(
  agreement: ResolveDisputeAgreement,
  milestone: Pick<Milestone, "status">,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
): boolean {
  return (
    agreement.status === "Active" &&
    milestone.status === "Disputed" &&
    wallet.isConnected &&
    wallet.isTestnet &&
    typeof wallet.address === "string" &&
    wallet.address === agreement.resolver
  );
}

/** Validate a Release, Refund or Split outcome against the milestone amount. */
export function validateDisputeOutcome(
  outcome: DisputeOutcome,
  milestoneAmount: string,
): DisputeOutcome {
  if (!outcome || typeof outcome !== "object") {
    throw new DisputeActionValidationError("Choose a dispute outcome.", "outcome");
  }
  let total: bigint;
  try {
    total = BigInt(milestoneAmount);
  } catch {
    throw new DisputeActionValidationError(
      "Milestone amount is invalid.",
      "outcome",
    );
  }
  if (total < BigInt(0)) {
    throw new DisputeActionValidationError(
      "Milestone amount is invalid.",
      "outcome",
    );
  }

  if (outcome.kind === "Release" || outcome.kind === "Refund") {
    return outcome;
  }
  if (outcome.kind !== "Split") {
    throw new DisputeActionValidationError("Choose a dispute outcome.", "outcome");
  }

  let client: bigint;
  let freelancer: bigint;
  try {
    if (!/^\d+$/.test(outcome.clientAmount)) {
      throw new Error("invalid");
    }
    client = BigInt(outcome.clientAmount);
  } catch {
    throw new DisputeActionValidationError(
      "Client split amount must be a non-negative stroop amount.",
      "clientAmount",
    );
  }
  try {
    if (!/^\d+$/.test(outcome.freelancerAmount)) {
      throw new Error("invalid");
    }
    freelancer = BigInt(outcome.freelancerAmount);
  } catch {
    throw new DisputeActionValidationError(
      "Freelancer split amount must be a non-negative stroop amount.",
      "freelancerAmount",
    );
  }
  if (client < BigInt(0) || freelancer < BigInt(0)) {
    throw new DisputeActionValidationError(
      "Split amounts cannot be negative.",
      "outcome",
    );
  }
  if (client + freelancer !== total) {
    throw new DisputeActionValidationError(
      "Split amounts must add up to the milestone amount.",
      "outcome",
    );
  }
  return outcome;
}

export function validateOpenDisputeInput(
  rawId: string,
  rawIndex: number,
  rawReasonHash: string,
  wallet: ConnectedWallet,
  agreement: OpenDisputeAgreement,
  milestone: OpenDisputeMilestone,
  currentTimeSeconds: number = Math.floor(Date.now() / 1000),
): { id: AgreementId; index: number; actor: string; reasonHash: string } {
  const id = validateId(rawId);
  const index = validateIndex(rawIndex);
  const actor = validateWalletAndNetwork(wallet);

  if (agreement.status !== "Active") {
    throw new DisputeActionValidationError(
      "Only an Active agreement allows disputes.",
      "status",
    );
  }
  if (actor !== agreement.client && actor !== agreement.freelancer) {
    throw new DisputeActionValidationError(
      "Only the client or the freelancer can open a dispute.",
      "wallet",
    );
  }
  if (milestone.status !== "Submitted") {
    throw new DisputeActionValidationError(
      "A dispute can be opened only on a Submitted milestone.",
      "status",
    );
  }
  if (currentTimeSeconds >= reviewDeadlineSeconds(milestone)) {
    throw new DisputeActionValidationError(
      "The review period for this milestone has ended. A dispute can no longer be opened.",
      "reviewDeadline",
    );
  }
  if (!isBytes32Hex(rawReasonHash)) {
    throw new DisputeActionValidationError(
      "Reason hash must be exactly 64 hexadecimal characters.",
      "reasonHash",
    );
  }
  return { id, index, actor, reasonHash: rawReasonHash.toLowerCase() };
}

export function validateResolveDisputeInput(
  rawId: string,
  rawIndex: number,
  outcome: DisputeOutcome,
  wallet: ConnectedWallet,
  agreement: ResolveDisputeAgreement,
  milestone: ResolveDisputeMilestone,
): { id: AgreementId; index: number; outcome: DisputeOutcome } {
  const id = validateId(rawId);
  const index = validateIndex(rawIndex);
  const actor = validateWalletAndNetwork(wallet);

  if (agreement.status !== "Active") {
    throw new DisputeActionValidationError(
      "Only an Active agreement allows dispute resolution.",
      "status",
    );
  }
  if (actor !== agreement.resolver) {
    throw new DisputeActionValidationError(
      "Only the stored resolver can resolve this dispute.",
      "wallet",
    );
  }
  if (milestone.status !== "Disputed") {
    throw new DisputeActionValidationError(
      "This milestone has no open dispute.",
      "status",
    );
  }
  return {
    id,
    index,
    outcome: validateDisputeOutcome(outcome, milestone.amount),
  };
}

/** Encode `(actor: Address, id: u64, index: u32, reason_hash: BytesN<32>)`. */
export function encodeOpenDisputeArgs(
  id: AgreementId,
  actor: string,
  index: number,
  reasonHash: string,
): xdr.ScVal[] {
  const parsedId = parseAgreementId(id);
  const parsedIndex = validateIndex(index);
  if (!StrKey.isValidEd25519PublicKey(actor)) {
    throw new DisputeActionValidationError(
      "A valid actor address is required.",
      "wallet",
    );
  }
  if (!isBytes32Hex(reasonHash)) {
    throw new DisputeActionValidationError(
      "Reason hash must be exactly 64 hexadecimal characters.",
      "reasonHash",
    );
  }
  return [
    nativeToScVal(actor, { type: "address" }),
    nativeToScVal(BigInt(parsedId), { type: "u64" }),
    nativeToScVal(parsedIndex, { type: "u32" }),
    nativeToScVal(hexToBytes32(reasonHash), { type: "bytes" }),
  ];
}

/** Encode the `DisputeOutcome` contract enum as a Soroban union vector. */
export function encodeDisputeOutcome(outcome: DisputeOutcome): xdr.ScVal {
  if (outcome.kind === "Release" || outcome.kind === "Refund") {
    return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(outcome.kind)]);
  }
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Split"),
    nativeToScVal(BigInt(outcome.clientAmount), { type: "i128" }),
    nativeToScVal(BigInt(outcome.freelancerAmount), { type: "i128" }),
  ]);
}

/** Encode `(id: u64, index: u32, outcome: DisputeOutcome)`. */
export function encodeResolveDisputeArgs(
  id: AgreementId,
  index: number,
  outcome: DisputeOutcome,
): xdr.ScVal[] {
  const parsedId = parseAgreementId(id);
  const parsedIndex = validateIndex(index);
  return [
    nativeToScVal(BigInt(parsedId), { type: "u64" }),
    nativeToScVal(parsedIndex, { type: "u32" }),
    encodeDisputeOutcome(outcome),
  ];
}

export async function openDispute(
  rawId: string,
  rawIndex: number,
  rawReasonHash: string,
  wallet: ConnectedWallet,
  agreement: OpenDisputeAgreement,
  milestone: OpenDisputeMilestone,
  options: DisputeActionOptions = {},
): Promise<TransactionResult> {
  const input = validateOpenDisputeInput(
    rawId,
    rawIndex,
    rawReasonHash,
    wallet,
    agreement,
    milestone,
  );
  const args = encodeOpenDisputeArgs(
    input.id,
    input.actor,
    input.index,
    input.reasonHash,
  );
  return submitContractCall({
    functionName: "open_dispute",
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

export async function resolveDispute(
  rawId: string,
  rawIndex: number,
  outcome: DisputeOutcome,
  wallet: ConnectedWallet,
  agreement: ResolveDisputeAgreement,
  milestone: ResolveDisputeMilestone,
  options: DisputeActionOptions = {},
): Promise<TransactionResult> {
  const input = validateResolveDisputeInput(
    rawId,
    rawIndex,
    outcome,
    wallet,
    agreement,
    milestone,
  );
  const args = encodeResolveDisputeArgs(input.id, input.index, input.outcome);
  return submitContractCall({
    functionName: "resolve_dispute",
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
