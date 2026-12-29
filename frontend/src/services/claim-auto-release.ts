import { StrKey, type rpc } from "@stellar/stellar-sdk";

import { getStellarConfig } from "@/lib/stellar-config";
import type { Agreement, AgreementId, Milestone } from "@/types/agreement";
import type { WalletState } from "@/types/wallet";

import {
  InvalidAgreementIdError,
  parseAgreementId,
} from "./agreements";
import {
  encodeMilestoneIndexArgs,
  isValidMilestoneIndex,
} from "./milestone-args";
import { reviewDeadlineSeconds } from "./request-revision";
import {
  submitContractCall,
  type ConnectedWallet,
  type FreighterSignTransaction,
  type TransactionResult,
} from "./transactions";

export type AutoReleaseAgreement = Pick<Agreement, "status">;
export type AutoReleaseMilestone = Pick<Milestone, "status" | "submittedAt">;

export type ClaimAutoReleaseInput = {
  id: AgreementId;
  index: number;
};

export type ClaimAutoReleaseOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type ClaimAutoReleaseResult = TransactionResult;

export class ClaimAutoReleaseValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "ClaimAutoReleaseValidationError";
    this.field = field;
  }
}

/**
 * Auto-release is permissionless. Any connected Testnet wallet can send the
 * transaction after the review period ends for a Submitted milestone.
 */
export function isClaimAutoReleaseEligible(
  agreement: AutoReleaseAgreement,
  milestone: AutoReleaseMilestone,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
  currentTimeSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  return (
    agreement.status === "Active" &&
    milestone.status === "Submitted" &&
    wallet.isConnected &&
    wallet.isTestnet &&
    currentTimeSeconds >= reviewDeadlineSeconds(milestone)
  );
}

export function validateClaimAutoReleaseInput(
  rawId: string,
  rawIndex: number,
  wallet: ConnectedWallet,
  agreement: AutoReleaseAgreement,
  milestone: AutoReleaseMilestone,
  currentTimeSeconds: number = Math.floor(Date.now() / 1000),
): ClaimAutoReleaseInput {
  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    throw new ClaimAutoReleaseValidationError(
      error instanceof Error ? error.message : "Agreement ID is invalid.",
      "agreementId",
    );
  }

  if (!isValidMilestoneIndex(rawIndex)) {
    throw new ClaimAutoReleaseValidationError(
      "Milestone index must be an unsigned 32-bit integer.",
      "index",
    );
  }

  if (
    !wallet ||
    typeof wallet.address !== "string" ||
    !StrKey.isValidEd25519PublicKey(wallet.address)
  ) {
    throw new ClaimAutoReleaseValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new ClaimAutoReleaseValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new ClaimAutoReleaseValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  if (agreement.status !== "Active") {
    throw new ClaimAutoReleaseValidationError(
      "Only an Active agreement allows auto-release.",
      "status",
    );
  }

  if (milestone.status !== "Submitted") {
    throw new ClaimAutoReleaseValidationError(
      "Only a Submitted milestone can be auto-released.",
      "status",
    );
  }

  if (currentTimeSeconds < reviewDeadlineSeconds(milestone)) {
    throw new ClaimAutoReleaseValidationError(
      "The review period for this milestone has not ended.",
      "reviewDeadline",
    );
  }

  return { id, index: rawIndex };
}

export function encodeClaimAutoReleaseArgs(
  id: AgreementId,
  index: number,
): import("@stellar/stellar-sdk").xdr.ScVal[] {
  return encodeMilestoneIndexArgs(id, index);
}

export async function claimAutoRelease(
  rawId: string,
  rawIndex: number,
  wallet: ConnectedWallet,
  agreement: AutoReleaseAgreement,
  milestone: AutoReleaseMilestone,
  options: ClaimAutoReleaseOptions = {},
): Promise<ClaimAutoReleaseResult> {
  const input = validateClaimAutoReleaseInput(
    rawId,
    rawIndex,
    wallet,
    agreement,
    milestone,
  );
  const args = encodeClaimAutoReleaseArgs(input.id, input.index);

  return submitContractCall({
    functionName: "claim_auto_release",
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
