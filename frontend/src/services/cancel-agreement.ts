import {
  StrKey,
  nativeToScVal,
  type rpc,
  type xdr,
} from "@stellar/stellar-sdk";

import { getStellarConfig } from "@/lib/stellar-config";
import type { Agreement, AgreementId, Milestone } from "@/types/agreement";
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

export type CancelAction = "cancel" | "request" | "withdraw" | "approve";

export type CancelAgreementInfo = Pick<
  Agreement,
  "status" | "client" | "freelancer" | "cancelRequester" | "openDisputes"
>;
export type CancelMilestoneInfo = Pick<Milestone, "status">;

export type CancelActionInput = {
  action: CancelAction;
  id: AgreementId;
  actor: string;
};

export type CancelActionOptions = {
  server?: rpc.Server;
  signTransaction?: FreighterSignTransaction;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type CancelActionResult = TransactionResult;

export class CancelAgreementValidationError extends InvalidAgreementIdError {
  readonly field?: string;

  constructor(message: string, field?: string) {
    super(message);
    this.name = "CancelAgreementValidationError";
    this.field = field;
  }
}

const FUNCTION_BY_ACTION: Record<CancelAction, string> = {
  cancel: "cancel_agreement",
  request: "request_cancel",
  withdraw: "withdraw_cancel",
  approve: "approve_cancel",
};

export const CANCEL_ACTION_FUNCTION_NAMES: Record<CancelAction, string> =
  FUNCTION_BY_ACTION;

function isParty(
  agreement: CancelAgreementInfo,
  address: string | null | undefined,
): boolean {
  return (
    typeof address === "string" &&
    (address === agreement.client || address === agreement.freelancer)
  );
}

function allMilestonesPending(milestones: CancelMilestoneInfo[]): boolean {
  return milestones.every((milestone) => milestone.status === "Pending");
}

function walletReady(
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
): boolean {
  return (
    wallet.isConnected &&
    wallet.isTestnet &&
    typeof wallet.address === "string" &&
    StrKey.isValidEd25519PublicKey(wallet.address)
  );
}

/**
 * Returns the single cancellation action available to the connected wallet,
 * or null. Cancel is available in Created/Accepted. Active cancellations need
 * all milestones Pending and no open disputes.
 */
export function getCancelAction(
  agreement: CancelAgreementInfo,
  milestones: CancelMilestoneInfo[],
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
): CancelAction | null {
  if (!walletReady(wallet)) {
    return null;
  }
  const address = wallet.address as string;
  if (!isParty(agreement, address)) {
    return null;
  }
  if (agreement.status === "Created" || agreement.status === "Accepted") {
    return "cancel";
  }
  if (agreement.status !== "Active") {
    return null;
  }
  if (agreement.cancelRequester === address) {
    return "withdraw";
  }
  if (agreement.cancelRequester === null) {
    if (agreement.openDisputes === 0 && allMilestonesPending(milestones)) {
      return "request";
    }
    return null;
  }
  if (
    agreement.openDisputes === 0 &&
    allMilestonesPending(milestones)
  ) {
    return "approve";
  }
  return null;
}

/** Eligibility helper for a specific action. */
export function isCancelActionEligible(
  action: CancelAction,
  agreement: CancelAgreementInfo,
  milestones: CancelMilestoneInfo[],
  wallet: Pick<WalletState, "isConnected" | "isTestnet" | "address">,
): boolean {
  return getCancelAction(agreement, milestones, wallet) === action;
}

export function validateCancelActionInput(
  action: CancelAction,
  rawId: string,
  wallet: ConnectedWallet,
  agreement: CancelAgreementInfo,
  milestones: CancelMilestoneInfo[],
): CancelActionInput {
  if (!(action in FUNCTION_BY_ACTION)) {
    throw new CancelAgreementValidationError("Unknown cancellation action.", "action");
  }

  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    throw new CancelAgreementValidationError(
      error instanceof Error ? error.message : "Agreement ID is invalid.",
      "agreementId",
    );
  }

  if (
    !wallet ||
    typeof wallet.address !== "string" ||
    !StrKey.isValidEd25519PublicKey(wallet.address)
  ) {
    throw new CancelAgreementValidationError(
      "A connected wallet address is required.",
      "wallet",
    );
  }

  let configPassphrase: string;
  try {
    configPassphrase = getStellarConfig().networkPassphrase;
  } catch {
    throw new CancelAgreementValidationError(
      "Stellar configuration could not be loaded.",
      "config",
    );
  }

  if (wallet.networkPassphrase !== configPassphrase) {
    throw new CancelAgreementValidationError(
      "The connected wallet is not on the configured Stellar network. Switch Freighter to Stellar Testnet and try again.",
      "wallet",
    );
  }

  if (!isParty(agreement, wallet.address)) {
    throw new CancelAgreementValidationError(
      "Only the client or the freelancer can change cancellation.",
      "wallet",
    );
  }

  if (action === "cancel") {
    if (agreement.status !== "Created" && agreement.status !== "Accepted") {
      throw new CancelAgreementValidationError(
        "An agreement can be cancelled directly only in Created or Accepted.",
        "status",
      );
    }
  } else if (action === "request") {
    if (agreement.status !== "Active") {
      throw new CancelAgreementValidationError(
        "Cancellation can be requested only for an Active agreement.",
        "status",
      );
    }
    if (agreement.cancelRequester !== null) {
      throw new CancelAgreementValidationError(
        "A cancellation request is already pending.",
        "status",
      );
    }
    if (agreement.openDisputes !== 0) {
      throw new CancelAgreementValidationError(
        "Cancellation is not allowed while a dispute is open.",
        "disputes",
      );
    }
    if (!allMilestonesPending(milestones)) {
      throw new CancelAgreementValidationError(
        "All milestones must be Pending to request cancellation.",
        "milestones",
      );
    }
  } else if (action === "withdraw") {
    if (agreement.status !== "Active") {
      throw new CancelAgreementValidationError(
        "Only an Active agreement can withdraw a cancellation request.",
        "status",
      );
    }
    if (agreement.cancelRequester !== wallet.address) {
      throw new CancelAgreementValidationError(
        "Only the wallet that requested cancellation can withdraw it.",
        "wallet",
      );
    }
  } else {
    if (agreement.status !== "Active") {
      throw new CancelAgreementValidationError(
        "Only an Active agreement can approve cancellation.",
        "status",
      );
    }
    if (agreement.cancelRequester === null) {
      throw new CancelAgreementValidationError(
        "There is no cancellation request to approve.",
        "status",
      );
    }
    if (agreement.cancelRequester === wallet.address) {
      throw new CancelAgreementValidationError(
        "The requester cannot approve their own cancellation request.",
        "wallet",
      );
    }
    if (agreement.openDisputes !== 0) {
      throw new CancelAgreementValidationError(
        "Cancellation is not allowed while a dispute is open.",
        "disputes",
      );
    }
    if (!allMilestonesPending(milestones)) {
      throw new CancelAgreementValidationError(
        "All milestones must be Pending to approve cancellation.",
        "milestones",
      );
    }
  }

  return { action, id, actor: wallet.address };
}

/** Encode `(actor: Address, id: u64)` for cancellation contract functions. */
export function encodeCancelActionArgs(
  id: AgreementId,
  actor: string,
): xdr.ScVal[] {
  const parsedId = parseAgreementId(id);
  if (typeof actor !== "string" || !StrKey.isValidEd25519PublicKey(actor)) {
    throw new CancelAgreementValidationError(
      "A valid actor address is required.",
      "wallet",
    );
  }
  return [
    nativeToScVal(actor, { type: "address" }),
    nativeToScVal(BigInt(parsedId), { type: "u64" }),
  ];
}

export async function runCancelAction(
  action: CancelAction,
  rawId: string,
  wallet: ConnectedWallet,
  agreement: CancelAgreementInfo,
  milestones: CancelMilestoneInfo[],
  options: CancelActionOptions = {},
): Promise<CancelActionResult> {
  const input = validateCancelActionInput(
    action,
    rawId,
    wallet,
    agreement,
    milestones,
  );
  const args = encodeCancelActionArgs(input.id, input.actor);

  return submitContractCall({
    functionName: FUNCTION_BY_ACTION[action],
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
