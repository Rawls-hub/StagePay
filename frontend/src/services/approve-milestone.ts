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
import {
  submitContractCall,
  type ConnectedWallet,
  type FreighterSignTransaction,
  type TransactionResult,
} from "./transactions";

export type ApprovalAgreement = Pick<Agreement, "status" | "client">;
export type ApprovalMilestone = Pick<Milestone, "status">;

export type ApproveMilestoneInput = {
  id: AgreementId;
  index: number;
};

export type ApproveMilestoneOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type ApproveMilestoneResult = TransactionResult;

export class ApproveMilestoneValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "ApproveMilestoneValidationError";
    this.field = field;
  }
}

/**
 * Milestone approval belongs to the client. The milestone must be Submitted
 * and the agreement must be Active.
 */
export function isApproveMilestoneEligible(
  agreement: ApprovalAgreement,
  milestone: ApprovalMilestone,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
): boolean {
  return (
    agreement.status === "Active" &&
    milestone.status === "Submitted" &&
    wallet.isConnected &&
    wallet.isTestnet &&
    typeof wallet.address === "string" &&
    wallet.address === agreement.client
  );
}

export function validateApproveMilestoneInput(
  rawId: string,
  rawIndex: number,
  wallet: ConnectedWallet,
  agreement: ApprovalAgreement,
  milestone: ApprovalMilestone,
): ApproveMilestoneInput {
  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    throw new ApproveMilestoneValidationError(
      error instanceof Error ? error.message : "Agreement ID is invalid.",
      "agreementId",
    );
  }

  if (!isValidMilestoneIndex(rawIndex)) {
    throw new ApproveMilestoneValidationError(
      "Milestone index must be an unsigned 32-bit integer.",
      "index",
    );
  }

  if (
    !wallet ||
    typeof wallet.address !== "string" ||
    !StrKey.isValidEd25519PublicKey(wallet.address)
  ) {
    throw new ApproveMilestoneValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new ApproveMilestoneValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new ApproveMilestoneValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  if (agreement.status !== "Active") {
    throw new ApproveMilestoneValidationError(
      "Only an Active agreement allows milestone approval.",
      "status",
    );
  }

  if (wallet.address !== agreement.client) {
    throw new ApproveMilestoneValidationError(
      "The connected wallet address must match the client address.",
      "wallet",
    );
  }

  if (milestone.status !== "Submitted") {
    throw new ApproveMilestoneValidationError(
      "Only a Submitted milestone can be approved.",
      "status",
    );
  }

  return { id, index: rawIndex };
}

export function encodeApproveMilestoneArgs(
  id: AgreementId,
  index: number,
): import("@stellar/stellar-sdk").xdr.ScVal[] {
  return encodeMilestoneIndexArgs(id, index);
}

export async function approveMilestone(
  rawId: string,
  rawIndex: number,
  wallet: ConnectedWallet,
  agreement: ApprovalAgreement,
  milestone: ApprovalMilestone,
  options: ApproveMilestoneOptions = {},
): Promise<ApproveMilestoneResult> {
  const input = validateApproveMilestoneInput(
    rawId,
    rawIndex,
    wallet,
    agreement,
    milestone,
  );
  const args = encodeApproveMilestoneArgs(input.id, input.index);

  return submitContractCall({
    functionName: "approve_milestone",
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
