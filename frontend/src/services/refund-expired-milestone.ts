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

export type RefundExpiredAgreement = Pick<Agreement, "status">;
export type RefundExpiredMilestoneInfo = Pick<Milestone, "status" | "deadline">;

export type RefundExpiredMilestoneInput = {
  id: AgreementId;
  index: number;
};

export type RefundExpiredMilestoneOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type RefundExpiredMilestoneResult = TransactionResult;

export class RefundExpiredMilestoneValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "RefundExpiredMilestoneValidationError";
    this.field = field;
  }
}

/**
 * Expired-milestone refunds are permissionless. Any connected Testnet wallet
 * can send the transaction strictly after the deadline for a Pending or
 * RevisionRequested milestone. The contract pays the stored client.
 */
export function isRefundExpiredMilestoneEligible(
  agreement: RefundExpiredAgreement,
  milestone: RefundExpiredMilestoneInfo,
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
  currentTimeSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  return (
    agreement.status === "Active" &&
    (milestone.status === "Pending" ||
      milestone.status === "RevisionRequested") &&
    wallet.isConnected &&
    wallet.isTestnet &&
    currentTimeSeconds > Number(milestone.deadline)
  );
}

export function validateRefundExpiredMilestoneInput(
  rawId: string,
  rawIndex: number,
  wallet: ConnectedWallet,
  agreement: RefundExpiredAgreement,
  milestone: RefundExpiredMilestoneInfo,
  currentTimeSeconds: number = Math.floor(Date.now() / 1000),
): RefundExpiredMilestoneInput {
  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    throw new RefundExpiredMilestoneValidationError(
      error instanceof Error ? error.message : "Agreement ID is invalid.",
      "agreementId",
    );
  }

  if (!isValidMilestoneIndex(rawIndex)) {
    throw new RefundExpiredMilestoneValidationError(
      "Milestone index must be an unsigned 32-bit integer.",
      "index",
    );
  }

  if (
    !wallet ||
    typeof wallet.address !== "string" ||
    !StrKey.isValidEd25519PublicKey(wallet.address)
  ) {
    throw new RefundExpiredMilestoneValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new RefundExpiredMilestoneValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new RefundExpiredMilestoneValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  if (agreement.status !== "Active") {
    throw new RefundExpiredMilestoneValidationError(
      "Only an Active agreement allows expired-milestone refunds.",
      "status",
    );
  }

  if (
    milestone.status !== "Pending" &&
    milestone.status !== "RevisionRequested"
  ) {
    throw new RefundExpiredMilestoneValidationError(
      "This milestone cannot be refunded in its current state.",
      "status",
    );
  }

  if (currentTimeSeconds <= Number(milestone.deadline)) {
    throw new RefundExpiredMilestoneValidationError(
      "The milestone deadline has not passed.",
      "deadline",
    );
  }

  return { id, index: rawIndex };
}

export function encodeRefundExpiredMilestoneArgs(
  id: AgreementId,
  index: number,
): import("@stellar/stellar-sdk").xdr.ScVal[] {
  return encodeMilestoneIndexArgs(id, index);
}

export async function refundExpiredMilestone(
  rawId: string,
  rawIndex: number,
  wallet: ConnectedWallet,
  agreement: RefundExpiredAgreement,
  milestone: RefundExpiredMilestoneInfo,
  options: RefundExpiredMilestoneOptions = {},
): Promise<RefundExpiredMilestoneResult> {
  const input = validateRefundExpiredMilestoneInput(
    rawId,
    rawIndex,
    wallet,
    agreement,
    milestone,
  );
  const args = encodeRefundExpiredMilestoneArgs(input.id, input.index);

  return submitContractCall({
    functionName: "refund_expired_milestone",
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
