"use client";

import { useEffect, useState } from "react";

import { useApproveMilestone } from "@/hooks/use-approve-milestone";
import { useClaimAutoRelease } from "@/hooks/use-claim-auto-release";
import { useOpenDispute } from "@/hooks/use-open-dispute";
import { useRefundExpiredMilestone } from "@/hooks/use-refund-expired-milestone";
import { useRequestRevision } from "@/hooks/use-request-revision";
import { useSubmitMilestone } from "@/hooks/use-submit-milestone";
import { useWallet } from "@/hooks/use-wallet";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isBytes32Hex } from "@/lib/bytes32";
import { MAX_REVISIONS } from "@/lib/contract-rules";
import { formatTimestamp } from "@/lib/format";
import { isApproveMilestoneEligible } from "@/services/approve-milestone";
import { isClaimAutoReleaseEligible } from "@/services/claim-auto-release";
import { isOpenDisputeEligible } from "@/services/dispute-actions";
import { isRefundExpiredMilestoneEligible } from "@/services/refund-expired-milestone";
import {
  isRequestRevisionEligible,
  reviewDeadlineSeconds,
} from "@/services/request-revision";
import {
  isSubmitMilestoneEligible,
  nowSeconds,
} from "@/services/submit-milestone";
import type { Agreement, Milestone } from "@/types/agreement";

type MilestoneActionsProps = {
  agreement: Agreement;
  milestone: Milestone;
  index: number;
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

export function MilestoneActions({
  agreement,
  milestone,
  index,
  onConfirmed,
}: MilestoneActionsProps) {
  const wallet = useWallet();
  const submitAction = useSubmitMilestone();
  const revisionAction = useRequestRevision();
  const approvalAction = useApproveMilestone();
  const autoReleaseAction = useClaimAutoRelease();
  const refundAction = useRefundExpiredMilestone();
  const openDisputeAction = useOpenDispute();

  const [now, setNow] = useState<number>(() => nowSeconds());
  const [submissionHash, setSubmissionHash] = useState<string>("");
  const [submissionTouched, setSubmissionTouched] = useState<boolean>(false);
  const [feedbackHash, setFeedbackHash] = useState<string>("");
  const [feedbackTouched, setFeedbackTouched] = useState<boolean>(false);
  const [reasonHash, setReasonHash] = useState<string>("");
  const [reasonTouched, setReasonTouched] = useState<boolean>(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(nowSeconds()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const canSubmit = isSubmitMilestoneEligible(
    agreement,
    milestone,
    wallet,
    now,
  );
  const canRequestRevision = isRequestRevisionEligible(
    agreement,
    milestone,
    wallet,
    now,
  );
  const canApprove = isApproveMilestoneEligible(agreement, milestone, wallet);
  const canClaimAutoRelease = isClaimAutoReleaseEligible(
    agreement,
    milestone,
    wallet,
    now,
  );
  const canRefundExpired = isRefundExpiredMilestoneEligible(
    agreement,
    milestone,
    wallet,
    now,
  );
  const canOpenDispute = isOpenDisputeEligible(agreement, milestone, wallet, now);

  const submissionPending = submitAction.result?.status === "pending";
  const revisionPending = revisionAction.result?.status === "pending";
  const approvalPending = approvalAction.result?.status === "pending";
  const autoReleasePending = autoReleaseAction.result?.status === "pending";
  const refundPending = refundAction.result?.status === "pending";
  const openDisputePending = openDisputeAction.result?.status === "pending";
  const submissionBusy = submitAction.isSubmitting || submissionPending;
  const revisionBusy = revisionAction.isSubmitting || revisionPending;
  const approvalBusy = approvalAction.isSubmitting || approvalPending;
  const autoReleaseBusy = autoReleaseAction.isSubmitting || autoReleasePending;
  const refundBusy = refundAction.isSubmitting || refundPending;
  const openDisputeBusy = openDisputeAction.isSubmitting || openDisputePending;

  const trimmedSubmissionHash = submissionHash.trim();
  let submissionError: string | undefined;
  if (submissionTouched) {
    if (trimmedSubmissionHash.length === 0) {
      submissionError = "Submission hash is required.";
    } else if (!isBytes32Hex(trimmedSubmissionHash)) {
      submissionError = "Submission hash must be 64 hexadecimal characters.";
    }
  }
  const submissionValid = isBytes32Hex(trimmedSubmissionHash);

  const trimmedFeedbackHash = feedbackHash.trim();
  let feedbackError: string | undefined;
  if (feedbackTouched) {
    if (trimmedFeedbackHash.length === 0) {
      feedbackError = "Feedback hash is required.";
    } else if (!isBytes32Hex(trimmedFeedbackHash)) {
      feedbackError = "Feedback hash must be 64 hexadecimal characters.";
    }
  }
  const feedbackValid = isBytes32Hex(trimmedFeedbackHash);

  const trimmedReasonHash = reasonHash.trim();
  let reasonError: string | undefined;
  if (reasonTouched) {
    if (trimmedReasonHash.length === 0) {
      reasonError = "Reason hash is required.";
    } else if (!isBytes32Hex(trimmedReasonHash)) {
      reasonError = "Reason hash must be 64 hexadecimal characters.";
    }
  }
  const reasonValid = isBytes32Hex(trimmedReasonHash);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmissionTouched(true);
    if (!canSubmit || submissionBusy || !submissionValid) {
      return;
    }
    const result = await submitAction.submit(
      agreement.id,
      index,
      trimmedSubmissionHash,
      agreement,
      milestone,
    );
    if (result?.status === "confirmed") {
      setSubmissionHash("");
      setSubmissionTouched(false);
      await onConfirmed();
    }
  };

  const handleRevision = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedbackTouched(true);
    if (!canRequestRevision || revisionBusy || !feedbackValid) {
      return;
    }
    const result = await revisionAction.requestRevision(
      agreement.id,
      index,
      trimmedFeedbackHash,
      agreement,
      milestone,
    );
    if (result?.status === "confirmed") {
      setFeedbackHash("");
      setFeedbackTouched(false);
      await onConfirmed();
    }
  };

  const handleOpenDispute = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setReasonTouched(true);
    if (!canOpenDispute || openDisputeBusy || !reasonValid) {
      return;
    }
    const result = await openDisputeAction.open(
      agreement.id,
      index,
      trimmedReasonHash,
      agreement,
      milestone,
    );
    if (result?.status === "confirmed") {
      setReasonHash("");
      setReasonTouched(false);
      await onConfirmed();
    }
  };

  const handleApprove = async () => {
    if (!canApprove || approvalBusy) {
      return;
    }
    const result = await approvalAction.approve(
      agreement.id,
      index,
      agreement,
      milestone,
    );
    if (result?.status === "confirmed") {
      await onConfirmed();
    }
  };

  const handleClaimAutoRelease = async () => {
    if (!canClaimAutoRelease || autoReleaseBusy) {
      return;
    }
    const result = await autoReleaseAction.claim(
      agreement.id,
      index,
      agreement,
      milestone,
    );
    if (result?.status === "confirmed") {
      await onConfirmed();
    }
  };

  const handleRefundExpired = async () => {
    if (!canRefundExpired || refundBusy) {
      return;
    }
    const result = await refundAction.refund(
      agreement.id,
      index,
      agreement,
      milestone,
    );
    if (result?.status === "confirmed") {
      await onConfirmed();
    }
  };

  const showSubmitPanel =
    canSubmit ||
    submitAction.isSubmitting ||
    submissionPending ||
    submitAction.error !== null ||
    submitAction.result?.status === "confirmed" ||
    submitAction.result?.status === "failed";
  const showRevisionPanel =
    canRequestRevision ||
    revisionAction.isSubmitting ||
    revisionPending ||
    revisionAction.error !== null ||
    revisionAction.result?.status === "confirmed" ||
    revisionAction.result?.status === "failed";
  const showApprovalPanel =
    canApprove ||
    approvalAction.isSubmitting ||
    approvalPending ||
    approvalAction.error !== null ||
    approvalAction.result?.status === "confirmed" ||
    approvalAction.result?.status === "failed";
  const showAutoReleasePanel =
    canClaimAutoRelease ||
    autoReleaseAction.isSubmitting ||
    autoReleasePending ||
    autoReleaseAction.error !== null ||
    autoReleaseAction.result?.status === "confirmed" ||
    autoReleaseAction.result?.status === "failed";
  const showRefundPanel =
    canRefundExpired ||
    refundAction.isSubmitting ||
    refundPending ||
    refundAction.error !== null ||
    refundAction.result?.status === "confirmed" ||
    refundAction.result?.status === "failed";
  const showOpenDisputePanel =
    canOpenDispute ||
    openDisputeAction.isSubmitting ||
    openDisputePending ||
    openDisputeAction.error !== null ||
    openDisputeAction.result?.status === "confirmed" ||
    openDisputeAction.result?.status === "failed";

  if (
    !showSubmitPanel &&
    !showRevisionPanel &&
    !showApprovalPanel &&
    !showAutoReleasePanel &&
    !showRefundPanel &&
    !showOpenDisputePanel
  ) {
    return null;
  }

  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      <p className="text-xs leading-5 text-ink-muted">
        The contract stores a 32-byte hash for each submission and each feedback
        message. It does not store files. Enter 64 hexadecimal characters.
      </p>

      {showSubmitPanel ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-ink">
            {milestone.status === "RevisionRequested"
              ? "Resubmit milestone"
              : "Submit milestone"}
          </p>
          {milestone.status === "RevisionRequested" && milestone.feedbackHash ? (
            <p className="break-all font-mono text-xs text-ink-muted">
              Feedback hash: {milestone.feedbackHash}
            </p>
          ) : null}
          <form className="space-y-3" onSubmit={handleSubmit} noValidate>
            <Input
              id={`milestone-${index}-submission-hash`}
              label="Submission hash (64 hex characters)"
              value={submissionHash}
              onChange={(event) => {
                setSubmissionHash(event.target.value);
                setSubmissionTouched(true);
              }}
              placeholder={index === 0 ? "abcd... (64 hex characters)" : undefined}
              disabled={submissionBusy || !canSubmit}
              error={submissionError}
              hint="Hash of your submitted work. Files are not uploaded."
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={submissionBusy || !canSubmit || !submissionValid}
              >
                {submitAction.isSubmitting
                  ? "Submitting…"
                  : milestone.status === "RevisionRequested"
                    ? "Resubmit milestone"
                    : "Submit milestone"}
              </Button>
              {milestone.status === "RevisionRequested" ? (
                <p className="text-xs leading-5 text-ink-muted">
                  Revision {milestone.revisionCount} of {MAX_REVISIONS}
                  {" "}requested. Submit before the deadline shown above.
                </p>
              ) : null}
            </div>
          </form>

          {submitAction.error ? (
            <div
              role="alert"
              className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
            >
              <p className="font-semibold">
                {submitAction.errorType
                  ? (errorTitleByType[submitAction.errorType] ??
                    "Could not submit milestone")
                  : "Could not submit milestone"}
              </p>
              <p>{submitAction.error}</p>
              {submitAction.errorHash ? (
                <p className="break-all font-mono">
                  Transaction hash: {submitAction.errorHash}
                </p>
              ) : null}
            </div>
          ) : null}

          {submitAction.result?.status === "pending" ? (
            <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
              <p className="font-semibold">Submission pending</p>
              <p>{submitAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {submitAction.result.hash}
              </p>
            </div>
          ) : null}

          {submitAction.result?.status === "failed" ? (
            <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
              <p className="font-semibold">Submission failed</p>
              <p>{submitAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {submitAction.result.hash}
              </p>
            </div>
          ) : null}

          {submitAction.result?.status === "confirmed" ? (
            <div className="space-y-1 rounded-control border border-emerald-border bg-emerald-soft p-3 text-xs leading-5 text-emerald">
              <p className="font-semibold">Milestone submitted</p>
              <p className="break-all font-mono">
                Transaction hash: {submitAction.result.hash}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {showApprovalPanel ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-ink">
            Approve milestone and release payment
          </p>
          <p className="text-xs leading-5 text-ink-muted">
            As the client, approving this milestone releases its amount to the
            freelancer on-chain. This action cannot be undone.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={() => void handleApprove()}
              disabled={approvalBusy || !canApprove}
            >
              {approvalAction.isSubmitting
                ? "Approving milestone…"
                : "Approve and release payment"}
            </Button>
          </div>

          {approvalAction.error ? (
            <div
              role="alert"
              className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
            >
              <p className="font-semibold">
                {approvalAction.errorType
                  ? (errorTitleByType[approvalAction.errorType] ??
                    "Could not approve milestone")
                  : "Could not approve milestone"}
              </p>
              <p>{approvalAction.error}</p>
              {approvalAction.errorHash ? (
                <p className="break-all font-mono">
                  Transaction hash: {approvalAction.errorHash}
                </p>
              ) : null}
            </div>
          ) : null}

          {approvalAction.result?.status === "pending" ? (
            <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
              <p className="font-semibold">Approval pending</p>
              <p>{approvalAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {approvalAction.result.hash}
              </p>
            </div>
          ) : null}

          {approvalAction.result?.status === "failed" ? (
            <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
              <p className="font-semibold">Approval failed</p>
              <p>{approvalAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {approvalAction.result.hash}
              </p>
            </div>
          ) : null}

          {approvalAction.result?.status === "confirmed" ? (
            <div className="space-y-1 rounded-control border border-emerald-border bg-emerald-soft p-3 text-xs leading-5 text-emerald">
              <p className="font-semibold">
                Milestone approved and payment released
              </p>
              <p className="break-all font-mono">
                Transaction hash: {approvalAction.result.hash}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {showAutoReleasePanel ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-ink">Claim auto-release</p>
          <p className="text-xs leading-5 text-ink-muted">
            The review period has ended. Anyone with a connected Testnet wallet
            can send this transaction. It pays the stored freelancer. It is not
            a background process.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleClaimAutoRelease()}
              disabled={autoReleaseBusy || !canClaimAutoRelease}
            >
              {autoReleaseAction.isSubmitting
                ? "Claiming auto-release…"
                : "Claim auto-release"}
            </Button>
          </div>

          {autoReleaseAction.error ? (
            <div
              role="alert"
              className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
            >
              <p className="font-semibold">
                {autoReleaseAction.errorType
                  ? (errorTitleByType[autoReleaseAction.errorType] ??
                    "Could not claim auto-release")
                  : "Could not claim auto-release"}
              </p>
              <p>{autoReleaseAction.error}</p>
              {autoReleaseAction.errorHash ? (
                <p className="break-all font-mono">
                  Transaction hash: {autoReleaseAction.errorHash}
                </p>
              ) : null}
            </div>
          ) : null}

          {autoReleaseAction.result?.status === "pending" ? (
            <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
              <p className="font-semibold">Auto-release pending</p>
              <p>{autoReleaseAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {autoReleaseAction.result.hash}
              </p>
            </div>
          ) : null}

          {autoReleaseAction.result?.status === "failed" ? (
            <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
              <p className="font-semibold">Auto-release failed</p>
              <p>{autoReleaseAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {autoReleaseAction.result.hash}
              </p>
            </div>
          ) : null}

          {autoReleaseAction.result?.status === "confirmed" ? (
            <div className="space-y-1 rounded-control border border-emerald-border bg-emerald-soft p-3 text-xs leading-5 text-emerald">
              <p className="font-semibold">Auto-release confirmed</p>
              <p className="break-all font-mono">
                Transaction hash: {autoReleaseAction.result.hash}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {showRefundPanel ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-ink">
            Refund expired milestone
          </p>
          <p className="text-xs leading-5 text-ink-muted">
            This milestone passed its deadline without a submission. Anyone
            with a connected Testnet wallet can send this transaction. It
            refunds the stored client for this milestone.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleRefundExpired()}
              disabled={refundBusy || !canRefundExpired}
            >
              {refundAction.isSubmitting
                ? "Refunding milestone…"
                : "Refund expired milestone"}
            </Button>
          </div>

          {refundAction.error ? (
            <div
              role="alert"
              className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
            >
              <p className="font-semibold">
                {refundAction.errorType
                  ? (errorTitleByType[refundAction.errorType] ??
                    "Could not refund milestone")
                  : "Could not refund milestone"}
              </p>
              <p>{refundAction.error}</p>
              {refundAction.errorHash ? (
                <p className="break-all font-mono">
                  Transaction hash: {refundAction.errorHash}
                </p>
              ) : null}
            </div>
          ) : null}

          {refundAction.result?.status === "pending" ? (
            <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
              <p className="font-semibold">Refund pending</p>
              <p>{refundAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {refundAction.result.hash}
              </p>
            </div>
          ) : null}

          {refundAction.result?.status === "failed" ? (
            <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
              <p className="font-semibold">Refund failed</p>
              <p>{refundAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {refundAction.result.hash}
              </p>
            </div>
          ) : null}

          {refundAction.result?.status === "confirmed" ? (
            <div className="space-y-1 rounded-control border border-emerald-border bg-emerald-soft p-3 text-xs leading-5 text-emerald">
              <p className="font-semibold">Refund confirmed</p>
              <p className="break-all font-mono">
                Transaction hash: {refundAction.result.hash}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {showOpenDisputePanel ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-ink">Open a dispute</p>
          <p className="text-xs leading-5 text-ink-muted">
            Either party can open one dispute on a Submitted milestone before
            the review period ends. A dispute pauses the milestone for the
            resolver. Enter 64 hexadecimal characters for the reason hash.
          </p>
          <form className="space-y-3" onSubmit={handleOpenDispute} noValidate>
            <Input
              id={`milestone-${index}-reason-hash`}
              label="Reason hash (64 hex characters)"
              value={reasonHash}
              onChange={(event) => {
                setReasonHash(event.target.value);
                setReasonTouched(true);
              }}
              placeholder="abcd... (64 hex characters)"
              disabled={openDisputeBusy}
              error={reasonError}
              hint="Hash of the dispute reason. Files are not uploaded."
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                variant="destructive"
                disabled={openDisputeBusy || !reasonValid}
              >
                {openDisputeAction.isSubmitting
                  ? "Opening dispute…"
                  : "Open dispute"}
              </Button>
            </div>
          </form>

          {openDisputeAction.error ? (
            <div
              role="alert"
              className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
            >
              <p className="font-semibold">
                {openDisputeAction.errorType
                  ? (errorTitleByType[openDisputeAction.errorType] ??
                    "Could not open dispute")
                  : "Could not open dispute"}
              </p>
              <p>{openDisputeAction.error}</p>
              {openDisputeAction.errorHash ? (
                <p className="break-all font-mono">
                  Transaction hash: {openDisputeAction.errorHash}
                </p>
              ) : null}
            </div>
          ) : null}

          {openDisputeAction.result?.status === "pending" ? (
            <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
              <p className="font-semibold">Dispute pending</p>
              <p>{openDisputeAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {openDisputeAction.result.hash}
              </p>
            </div>
          ) : null}

          {openDisputeAction.result?.status === "failed" ? (
            <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
              <p className="font-semibold">Dispute failed</p>
              <p>{openDisputeAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {openDisputeAction.result.hash}
              </p>
            </div>
          ) : null}

          {openDisputeAction.result?.status === "confirmed" ? (
            <div className="space-y-1 rounded-control border border-emerald-border bg-emerald-soft p-3 text-xs leading-5 text-emerald">
              <p className="font-semibold">Dispute opened</p>
              <p className="break-all font-mono">
                Transaction hash: {openDisputeAction.result.hash}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {showRevisionPanel ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-ink">Request a revision</p>
          <p className="text-xs leading-5 text-ink-muted">
            Revisions used: {milestone.revisionCount} of {MAX_REVISIONS}. Review
            period ends:{" "}
            {formatTimestamp(String(reviewDeadlineSeconds(milestone)))}.
          </p>
          <form className="space-y-3" onSubmit={handleRevision} noValidate>
            <Input
              id={`milestone-${index}-feedback-hash`}
              label="Feedback hash (64 hex characters)"
              value={feedbackHash}
              onChange={(event) => {
                setFeedbackHash(event.target.value);
                setFeedbackTouched(true);
              }}
              placeholder="abcd... (64 hex characters)"
              disabled={revisionBusy || !canRequestRevision}
              error={feedbackError}
              hint="Hash of your feedback. Files are not uploaded."
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                variant="secondary"
                disabled={revisionBusy || !canRequestRevision || !feedbackValid}
              >
                {revisionAction.isSubmitting
                  ? "Requesting revision…"
                  : "Request revision"}
              </Button>
            </div>
          </form>

          {revisionAction.error ? (
            <div
              role="alert"
              className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
            >
              <p className="font-semibold">
                {revisionAction.errorType
                  ? (errorTitleByType[revisionAction.errorType] ??
                    "Could not request revision")
                  : "Could not request revision"}
              </p>
              <p>{revisionAction.error}</p>
              {revisionAction.errorHash ? (
                <p className="break-all font-mono">
                  Transaction hash: {revisionAction.errorHash}
                </p>
              ) : null}
            </div>
          ) : null}

          {revisionAction.result?.status === "pending" ? (
            <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
              <p className="font-semibold">Revision request pending</p>
              <p>{revisionAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {revisionAction.result.hash}
              </p>
            </div>
          ) : null}

          {revisionAction.result?.status === "failed" ? (
            <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
              <p className="font-semibold">Revision request failed</p>
              <p>{revisionAction.result.message}</p>
              <p className="break-all font-mono">
                Transaction hash: {revisionAction.result.hash}
              </p>
            </div>
          ) : null}

          {revisionAction.result?.status === "confirmed" ? (
            <div className="space-y-1 rounded-control border border-emerald-border bg-emerald-soft p-3 text-xs leading-5 text-emerald">
              <p className="font-semibold">Revision requested</p>
              <p className="break-all font-mono">
                Transaction hash: {revisionAction.result.hash}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
