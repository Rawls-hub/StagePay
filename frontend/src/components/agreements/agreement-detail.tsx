"use client";

import { useAgreementDetails } from "@/hooks/use-agreement-details";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { formatTimestamp, formatXlm, shortenAddress } from "@/lib/format";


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

export function AgreementDetail({ selectedId }: AgreementDetailProps) {
  const details = useAgreementDetails(selectedId);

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

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Agreement {agreement.id}</CardTitle>
            <Badge tone={agreementStatusTone[agreement.status] ?? "neutral"}>
              {agreement.status}
            </Badge>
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
                      label="Deliverable hash"
                      value={shortenAddress(milestone.deliverableHash, {
                        leading: 10,
                        trailing: 8,
                      })}
                    />
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}