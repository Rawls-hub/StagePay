"use client";

import { useState } from "react";

import { useCancelAgreement } from "@/hooks/use-cancel-agreement";
import { useWallet } from "@/hooks/use-wallet";

import { Button } from "@/components/ui/button";
import {
  getCancelAction,
  type CancelAction,
  type CancelAgreementInfo,
  type CancelMilestoneInfo,
} from "@/services/cancel-agreement";
import type { Agreement, Milestone } from "@/types/agreement";

type AgreementCancelActionsProps = {
  agreement: Agreement;
  milestones: Milestone[];
  onConfirmed: () => Promise<void> | void;
};

const errorTitleByType: Record<string, string> = {
  user_rejected: "Signature request rejected",
  wallet: "Wallet error",
  simulation: "Simulation error",
  submission: "Submission error",
  not_submitted: "Transaction not submitted",
  storage: "Storage error",
  rpc: "RPC error",
  config: "Configuration error",
};

const ACTION_COPY: Record<
  CancelAction,
  { title: string; button: string; pendingButton: string; description: string }
> = {
  cancel: {
    title: "Cancel agreement",
    button: "Cancel agreement",
    pendingButton: "Cancelling agreement…",
    description:
      "This closes the agreement before work starts. Any escrowed funds return to the client and all milestones become Refunded. This cannot be undone.",
  },
  request: {
    title: "Request cancellation",
    button: "Request cancellation",
    pendingButton: "Requesting cancellation…",
    description:
      "Ask the other party to cancel this Active agreement. All milestones must be Pending and there must be no open disputes. The other party must approve before the agreement closes.",
  },
  withdraw: {
    title: "Withdraw cancellation request",
    button: "Withdraw cancellation request",
    pendingButton: "Withdrawing request…",
    description:
      "Only you, the requester, can withdraw this cancellation request.",
  },
  approve: {
    title: "Approve cancellation",
    button: "Approve cancellation",
    pendingButton: "Approving cancellation…",
    description:
      "The other party requested cancellation. Approving closes the agreement, returns escrowed funds to the client, and marks all milestones Refunded. This cannot be undone.",
  },
};

export function AgreementCancelActions({
  agreement,
  milestones,
  onConfirmed,
}: AgreementCancelActionsProps) {
  const wallet = useWallet();
  const cancelAction = useCancelAgreement();
  const [submittedAction, setSubmittedAction] = useState<CancelAction | null>(
    null,
  );

  const currentAction = getCancelAction(
    agreement as CancelAgreementInfo,
    milestones as CancelMilestoneInfo[],
    wallet,
  );
  const isPending = cancelAction.result?.status === "pending";
  const isBusy = cancelAction.isSubmitting || isPending;
  const showPanel =
    currentAction !== null ||
    cancelAction.error !== null ||
    cancelAction.result !== null;

  const handleRun = async () => {
    if (currentAction === null || isBusy) {
      return;
    }
    setSubmittedAction(currentAction);
    const result = await cancelAction.run(
      currentAction,
      agreement.id,
      agreement,
      milestones,
    );
    if (result?.status === "confirmed") {
      await onConfirmed();
    }
  };

  if (!showPanel) {
    return null;
  }

  const copy = currentAction ? ACTION_COPY[currentAction] : null;
  const submittedCopy = submittedAction ? ACTION_COPY[submittedAction] : null;

  return (
    <div className="space-y-4 border-t border-line pt-4">
      {copy && currentAction ? (
        <>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">{copy.title}</p>
            <p className="text-xs leading-5 text-ink-muted">
              {copy.description}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant={currentAction === "request" ? "secondary" : "destructive"}
              onClick={() => void handleRun()}
              disabled={isBusy}
            >
              {cancelAction.isSubmitting ? copy.pendingButton : copy.button}
            </Button>
          </div>
        </>
      ) : null}

      {cancelAction.error ? (
        <div
          role="alert"
          className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
        >
          <p className="font-semibold">
            {cancelAction.errorType
              ? (errorTitleByType[cancelAction.errorType] ??
                "Cancellation action failed")
              : "Cancellation action failed"}
          </p>
          <p>{cancelAction.error}</p>
          {cancelAction.errorHash ? (
            <p className="break-all font-mono">
              Transaction hash: {cancelAction.errorHash}
            </p>
          ) : null}
        </div>
      ) : null}

      {cancelAction.result?.status === "pending" ? (
        <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
          <p className="font-semibold">Cancellation pending</p>
          <p>{cancelAction.result.message}</p>
          <p className="break-all font-mono">
            Transaction hash: {cancelAction.result.hash}
          </p>
        </div>
      ) : null}

      {cancelAction.result?.status === "failed" ? (
        <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
          <p className="font-semibold">Cancellation failed</p>
          <p>{cancelAction.result.message}</p>
          <p className="break-all font-mono">
            Transaction hash: {cancelAction.result.hash}
          </p>
        </div>
      ) : null}

      {cancelAction.result?.status === "confirmed" ? (
        <div className="space-y-1 rounded-control border border-emerald-border bg-emerald-soft p-3 text-xs leading-5 text-emerald">
          <p className="font-semibold">
            {submittedAction === "withdraw"
              ? "Cancellation request withdrawn"
              : submittedAction === "request"
                ? "Cancellation requested"
                : "Agreement cancelled"}
          </p>
          <p className="break-all font-mono">
            Transaction hash: {cancelAction.result.hash}
          </p>
          {submittedCopy && submittedAction === "request" ? (
            <p>
              The other party must now approve the cancellation before the
              agreement closes.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
