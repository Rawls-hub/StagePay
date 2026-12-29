"use client";

import { useEffect, useState } from "react";

import { useAcceptAgreement } from "@/hooks/use-accept-agreement";
import { useAgreementAccounting } from "@/hooks/use-agreement-accounting";
import { useAgreementDetails } from "@/hooks/use-agreement-details";
import { useFundAgreement } from "@/hooks/use-fund-agreement";
import { useWallet } from "@/hooks/use-wallet";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { AgreementCancelActions } from "./agreement-cancel-actions";
import { DisputeResolution } from "./dispute-resolution";
import { MilestoneActions } from "./milestone-actions";
import { formatTimestamp, formatXlm, shortenAddress } from "@/lib/format";
import { stroopsToXlm, xlmToStroops } from "@/lib/xlm";
import { isAcceptAgreementEligible } from "@/services/accept-agreement";
import {
  getFundingSummary,
  isFundAgreementEligible,
} from "@/services/fund-agreement";


type AgreementDetailProps = {
  selectedId: string | null;
};

const agreementStatusTone: Record<string, "neutral" | "success" | "warning" | "info" | "danger"> = {
  Created: "info",
  Accepted: "warning",
  Active: "success",
  Completed: "success",
  Cancelled: "danger",
};

const milestoneStatusTone: Record<string, "neutral" | "success" | "warning" | "info" | "danger"> = {
  Pending: "neutral",
  Submitted: "warning",
  RevisionRequested: "info",
  Disputed: "danger",
  Released: "success",
  Refunded: "neutral",
  Split: "info",
};

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
        {label}
      </dt>
      <dd className="min-w-0 break-words text-sm text-ink sm:text-right">
        {value}
      </dd>
    </div>
  );
}

const transactionErrorTitleByType: Record<string, string> = {
  user_rejected: "Signature request rejected",
  wallet: "Wallet error",
  simulation: "Simulation error",
  submission: "Submission error",
  not_submitted: "Transaction not submitted",
  storage: "Storage error",
  rpc: "RPC error",
  config: "Configuration error",
};

export function AgreementDetail({ selectedId }: AgreementDetailProps) {
  const details = useAgreementDetails(selectedId);
  const wallet = useWallet();
  const accept = useAcceptAgreement();
  const funding = useFundAgreement();
  const accountingState = useAgreementAccounting(selectedId);
  const [fundAmount, setFundAmount] = useState<string>("");
  const [fundAmountTouched, setFundAmountTouched] = useState<boolean>(false);

  useEffect(() => {
    accept.reset();
    funding.reset();
    setFundAmount("");
    setFundAmountTouched(false);
  }, [selectedId, accept.reset, funding.reset]);

  if (selectedId === null) {
    return (
      <Card>
        <CardContent>
          <EmptyState
            title="Select an agreement"
            description="Choose a discovered or imported agreement to view its details and milestones."
          />
        </CardContent>
      </Card>
    );
  }

  if (details.status === "loading" || details.isLoading) {
    return (
      <Card>
        <CardContent className="space-y-3">
          <p className="text-sm font-medium text-ink">Loading agreement…</p>
          <p className="text-xs text-ink-muted">
            Reading agreement {selectedId} from the deployed contract.
          </p>
        </CardContent>
      </Card>
    );
  }

  if (details.status === "not_found") {
    return (
      <Card>
        <CardContent>
          <EmptyState
            title="Agreement not found"
            description={`Agreement ${selectedId} was not found on the deployed contract.`}
          />
        </CardContent>
      </Card>
    );
  }

  if (details.status === "error") {
    return (
      <Card>
        <CardContent className="space-y-3">
          <p className="text-sm font-medium text-danger">Could not load agreement</p>
          <p className="text-xs leading-5 text-ink-muted">
            {details.error ?? "An unexpected error occurred."}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (details.status !== "success" || details.agreement === null) {
    return null;
  }

  const agreement = details.agreement;
  const canAccept = isAcceptAgreementEligible(agreement, wallet);
  const isAcceptancePending = accept.result?.status === "pending";
  const isAcceptanceConfirmed = accept.result?.status === "confirmed";
  const canFund = isFundAgreementEligible(agreement, wallet);
  const isFundingPending = funding.result?.status === "pending";
  const isFundingConfirmed = funding.result?.status === "confirmed";
  const fundingSummary = canFund ? getFundingSummary(agreement) : null;
  const remainingStroops = fundingSummary?.remainingAmount ?? "0";
  const fundStroops = xlmToStroops(fundAmount);
  const isFullyFunded = BigInt(remainingStroops) <= BigInt(0);
  const fundingIsBusy = funding.isSubmitting || isFundingPending;

  let fundAmountError: string | undefined;
  if (canFund && fundAmountTouched) {
    if (fundAmount.trim().length === 0) {
      fundAmountError = "Funding amount is required.";
    } else if (fundStroops === null) {
      fundAmountError =
        fundAmount.includes(".") && fundAmount.split(".")[1].length > 7
          ? "Use at most 7 decimal places."
          : "Enter a valid XLM amount.";
    } else if (BigInt(fundStroops) <= BigInt(0)) {
      fundAmountError = "Amount must be greater than zero.";
    } else if (BigInt(fundStroops) > BigInt(remainingStroops)) {
      fundAmountError = `Amount cannot exceed the remaining balance (${formatXlm(remainingStroops)}).`;
    }
  }

  const fundAmountIsValid =
    canFund &&
    !isFullyFunded &&
    fundStroops !== null &&
    BigInt(fundStroops) > BigInt(0) &&
    BigInt(fundStroops) <= BigInt(remainingStroops);

  const refreshAfterTransaction = async () => {
    await Promise.all([details.refresh(), accountingState.refresh()]);
  };

  const handleAccept = async () => {
    if (!canAccept || accept.isSubmitting || isAcceptancePending) {
      return;
    }
    const result = await accept.accept(agreement.id);
    if (result?.status === "confirmed") {
      await refreshAfterTransaction();
    }
  };

  const handleFund = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFundAmountTouched(true);
    if (!canFund || fundingIsBusy || !fundAmountIsValid || fundStroops === null) {
      return;
    }
    const result = await funding.fund(agreement.id, fundStroops, agreement);
    if (result?.status === "confirmed") {
      setFundAmount("");
      setFundAmountTouched(false);
      await refreshAfterTransaction();
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Agreement {agreement.id}</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={agreementStatusTone[agreement.status] ?? "neutral"}>
                {agreement.status}
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshAfterTransaction()}
                disabled={details.isLoading || accountingState.isLoading}
              >
                Refresh
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="space-y-3">
            <DetailRow label="Client" value={shortenAddress(agreement.client)} />
            <DetailRow
              label="Freelancer"
              value={shortenAddress(agreement.freelancer)}
            />
            <DetailRow label="Resolver" value={shortenAddress(agreement.resolver)} />
            <DetailRow label="Total amount" value={formatXlm(agreement.totalAmount)} />
            <DetailRow
              label="Deposited"
              value={formatXlm(agreement.totalDeposited)}
            />
            <DetailRow label="Released" value={formatXlm(agreement.releasedTotal)} />
            <DetailRow label="Refunded" value={formatXlm(agreement.refundedTotal)} />
            <DetailRow
              label="Milestones"
              value={`${agreement.milestoneCount} total, ${agreement.terminalCount} terminal`}
            />
            <DetailRow
              label="Open disputes"
              value={String(agreement.openDisputes)}
            />
            <DetailRow
              label="Created"
              value={formatTimestamp(agreement.createdAt)}
            />
            <DetailRow
              label="Accepted"
              value={formatTimestamp(agreement.acceptedAt)}
            />
            <DetailRow
              label="Pending scope"
              value={
                agreement.pendingScopeId === null
                  ? "None"
                  : String(agreement.pendingScopeId)
              }
            />
            <DetailRow
              label="Cancel requester"
              value={
                agreement.cancelRequester === null
                  ? "None"
                  : shortenAddress(agreement.cancelRequester)
              }
            />
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Escrow accounting</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {accountingState.accounting ? (
            <dl className="space-y-3">
              <DetailRow
                label="Escrow balance"
                value={formatXlm(accountingState.accounting.escrowBalance)}
              />
              <DetailRow
                label="Total deposited"
                value={formatXlm(accountingState.accounting.totalDeposited)}
              />
              <DetailRow
                label="Released total"
                value={formatXlm(accountingState.accounting.releasedTotal)}
              />
              <DetailRow
                label="Refunded total"
                value={formatXlm(accountingState.accounting.refundedTotal)}
              />
              <DetailRow
                label="Outstanding obligations"
                value={formatXlm(
                  accountingState.accounting.outstandingObligations,
                )}
              />
            </dl>
          ) : accountingState.error ? (
            <p className="text-xs leading-5 text-ink-muted">
              Escrow accounting could not be loaded: {accountingState.error}
            </p>
          ) : (
            <p className="text-xs leading-5 text-ink-muted">
              {accountingState.isLoading
                ? "Loading escrow accounting…"
                : "Escrow accounting is not available yet."}
            </p>
          )}
        </CardContent>
      </Card>

      {canAccept && !isAcceptanceConfirmed ? (
        <Card>
          <CardHeader>
            <CardTitle>Freelancer acceptance</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm leading-6 text-ink-muted">
              Accept this agreement as the freelancer. Freighter will ask you to
              sign one Stellar Testnet transaction.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                onClick={() => void handleAccept()}
                disabled={accept.isSubmitting || isAcceptancePending}
              >
                {accept.isSubmitting
                  ? "Accepting agreement…"
                  : "Accept agreement"}
              </Button>
            </div>

            {accept.error ? (
              <div
                role="alert"
                className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
              >
                <p className="font-semibold">
                  {accept.errorType
                    ? (transactionErrorTitleByType[accept.errorType] ??
                      "Could not accept agreement")
                    : "Could not accept agreement"}
                </p>
                <p>{accept.error}</p>
                {accept.errorHash ? (
                  <p className="break-all font-mono">
                    Transaction hash: {accept.errorHash}
                  </p>
                ) : null}
              </div>
            ) : null}

            {accept.result?.status === "pending" ? (
              <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
                <p className="font-semibold">Acceptance pending</p>
                <p>{accept.result.message}</p>
                <p className="break-all font-mono">
                  Transaction hash: {accept.result.hash}
                </p>
              </div>
            ) : null}

            {accept.result?.status === "failed" ? (
              <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
                <p className="font-semibold">Acceptance failed</p>
                <p>{accept.result.message}</p>
                <p className="break-all font-mono">
                  Transaction hash: {accept.result.hash}
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {isAcceptanceConfirmed ? (
        <Card>
          <CardHeader>
            <CardTitle>Agreement accepted</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="text-ink-muted">
              The acceptance transaction was confirmed on Stellar Testnet.
            </p>
            {accept.result?.status === "confirmed" ? (
              <p className="break-all font-mono text-xs text-ink">
                Transaction hash: {accept.result.hash}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {canFund && fundingSummary ? (
        <Card>
          <CardHeader>
            <CardTitle>Fund escrow</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="space-y-3">
              <DetailRow
                label="Total agreement amount"
                value={formatXlm(fundingSummary.totalAmount)}
              />
              <DetailRow
                label="Amount deposited"
                value={formatXlm(fundingSummary.depositedAmount)}
              />
              <DetailRow
                label="Remaining to fund"
                value={formatXlm(fundingSummary.remainingAmount)}
              />
              {funding.accounting ? (
                <DetailRow
                  label="Escrow balance"
                  value={formatXlm(funding.accounting.escrowBalance)}
                />
              ) : null}
            </dl>

            <form className="space-y-3" onSubmit={handleFund} noValidate>
              <Input
                id="fund-amount"
                label="Funding amount (XLM)"
                value={fundAmount}
                onChange={(event) => {
                  setFundAmount(event.target.value);
                  setFundAmountTouched(true);
                }}
                placeholder="e.g. 10.00"
                inputMode="decimal"
                disabled={fundingIsBusy || isFullyFunded}
                error={fundAmountError}
                hint={
                  isFullyFunded
                    ? "This agreement is fully funded."
                    : `Enter up to ${formatXlm(fundingSummary.remainingAmount)}. Partial funding is allowed.`
                }
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  disabled={fundingIsBusy || !fundAmountIsValid}
                >
                  {funding.isSubmitting
                    ? "Funding agreement…"
                    : "Fund agreement"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={fundingIsBusy || isFullyFunded}
                  onClick={() => {
                    const remainingXlm = stroopsToXlm(
                      fundingSummary.remainingAmount,
                    );
                    if (remainingXlm !== null) {
                      setFundAmount(remainingXlm);
                      setFundAmountTouched(true);
                    }
                  }}
                >
                  Fund remaining
                </Button>
              </div>
            </form>

            {funding.error ? (
              <div
                role="alert"
                className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
              >
                <p className="font-semibold">
                  {funding.errorType
                    ? (transactionErrorTitleByType[funding.errorType] ??
                      "Could not fund agreement")
                    : "Could not fund agreement"}
                </p>
                <p>{funding.error}</p>
                {funding.errorHash ? (
                  <p className="break-all font-mono">
                    Transaction hash: {funding.errorHash}
                  </p>
                ) : null}
              </div>
            ) : null}

            {funding.result?.status === "pending" ? (
              <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
                <p className="font-semibold">Funding pending</p>
                <p>{funding.result.message}</p>
                <p className="break-all font-mono">
                  Transaction hash: {funding.result.hash}
                </p>
              </div>
            ) : null}

            {funding.result?.status === "failed" ? (
              <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
                <p className="font-semibold">Funding failed</p>
                <p>{funding.result.message}</p>
                <p className="break-all font-mono">
                  Transaction hash: {funding.result.hash}
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {isFundingConfirmed ? (
        <Card>
          <CardHeader>
            <CardTitle>Funding confirmed</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="text-ink-muted">
              The funding transaction was confirmed on Stellar Testnet.
            </p>
            {funding.result?.status === "confirmed" ? (
              <p className="break-all font-mono text-xs text-ink">
                Transaction hash: {funding.result.hash}
              </p>
            ) : null}
            {funding.accounting ? (
              <dl className="space-y-2 pt-2">
                <DetailRow
                  label="Escrow balance"
                  value={formatXlm(funding.accounting.escrowBalance)}
                />
                <DetailRow
                  label="Outstanding obligations"
                  value={formatXlm(funding.accounting.outstandingObligations)}
                />
              </dl>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Cancellation</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          {agreement.cancelRequester ? (
            <p className="text-xs leading-5 text-ink-muted">
              Cancellation requested by{
                " "
              }{shortenAddress(agreement.cancelRequester)}. All milestones
              must be Pending and no dispute may be open before the other party
              can approve.
            </p>
          ) : (
            <p className="text-xs leading-5 text-ink-muted">
              Direct cancellation is available in Created and Accepted. In
              Active, either party can request cancellation while all milestones
              are Pending and no dispute is open. The other party must approve
              it.
            </p>
          )}
          <AgreementCancelActions
            key={agreement.id}
            agreement={agreement}
            milestones={details.milestones}
            onConfirmed={refreshAfterTransaction}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Milestones</CardTitle>
        </CardHeader>
        <CardContent>
          {details.milestones.length === 0 ? (
            <p className="text-sm text-ink-muted">No milestones found.</p>
          ) : (
            <ul className="space-y-3">
              {details.milestones.map((milestone, index) => (
                <li
                  key={`${agreement.id}-${index}`}
                  className="rounded-control border border-line bg-canvas/40 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm font-semibold text-ink">
                      Milestone {index + 1}
                    </p>
                    <Badge
                      tone={milestoneStatusTone[milestone.status] ?? "neutral"}
                    >
                      {milestone.status}
                    </Badge>
                  </div>
                  <dl className="mt-3 space-y-2">
                    <DetailRow label="Amount" value={formatXlm(milestone.amount)} />
                    <DetailRow
                      label="Deadline"
                      value={formatTimestamp(milestone.deadline, {
                        includeTime: false,
                      })}
                    />
                    <DetailRow
                      label="Submitted"
                      value={formatTimestamp(milestone.submittedAt)}
                    />
                    <DetailRow
                      label="Revisions"
                      value={String(milestone.revisionCount)}
                    />
                    <DetailRow
                      label="Revision requested"
                      value={formatTimestamp(milestone.revisionRequestedAt)}
                    />
                    <DetailRow
                      label="Deliverable hash"
                      value={shortenAddress(milestone.deliverableHash, {
                        leading: 10,
                        trailing: 8,
                      })}
                    />
                    <DetailRow
                      label="Submission hash"
                      value={
                        milestone.submissionHash
                          ? shortenAddress(milestone.submissionHash, {
                              leading: 10,
                              trailing: 8,
                            })
                          : "None"
                      }
                    />
                    <DetailRow
                      label="Feedback hash"
                      value={
                        milestone.feedbackHash
                          ? shortenAddress(milestone.feedbackHash, {
                              leading: 10,
                              trailing: 8,
                            })
                          : "None"
                      }
                    />
                  </dl>
                  <MilestoneActions
                    agreement={agreement}
                    milestone={milestone}
                    index={index}
                    onConfirmed={refreshAfterTransaction}
                  />
                  {milestone.status === "Disputed" ? (
                    <DisputeResolution
                      agreement={agreement}
                      milestone={milestone}
                      index={index}
                      onConfirmed={refreshAfterTransaction}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}