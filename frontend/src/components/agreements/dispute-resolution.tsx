"use client";

import { useEffect, useState } from "react";

import { useResolveDispute } from "@/hooks/use-resolve-dispute";
import { useWallet } from "@/hooks/use-wallet";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatTimestamp, formatXlm, shortenAddress } from "@/lib/format";
import { stroopsToXlm, xlmToStroops } from "@/lib/xlm";
import { getDispute } from "@/services/agreement-reads";
import {
  isResolveDisputeEligible,
  type ResolveDisputeAgreement,
  type ResolveDisputeMilestone,
} from "@/services/dispute-actions";
import type { Agreement, Dispute, DisputeOutcome, Milestone } from "@/types/agreement";

type DisputeResolutionProps = {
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

type OutcomeKind = "Release" | "Refund" | "Split";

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

export function DisputeResolution({
  agreement,
  milestone,
  index,
  onConfirmed,
}: DisputeResolutionProps) {
  const wallet = useWallet();
  const resolveAction = useResolveDispute();
  const [dispute, setDispute] = useState<Dispute | null>(null);
  const [disputeLoading, setDisputeLoading] = useState<boolean>(true);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [outcomeKind, setOutcomeKind] = useState<OutcomeKind>("Release");
  const [clientAmount, setClientAmount] = useState<string>("");
  const [freelancerAmount, setFreelancerAmount] = useState<string>("");
  const [splitTouched, setSplitTouched] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    setDispute(null);
    setDisputeLoading(true);
    setDisputeError(null);
    getDispute(agreement.id, index)
      .then((result) => {
        if (!active) {
          return;
        }
        setDispute(result.status === "found" ? result.value : null);
        setDisputeError(
          result.status === "not_found" ? "Dispute details were not found." : null,
        );
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setDispute(null);
        setDisputeError(
          error instanceof Error
            ? error.message
            : "Dispute details could not be loaded.",
        );
      })
      .finally(() => {
        if (active) {
          setDisputeLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [agreement.id, index]);

  const canResolve = isResolveDisputeEligible(
    agreement as ResolveDisputeAgreement,
    milestone,
    wallet,
  );
  const isPending = resolveAction.result?.status === "pending";
  const isBusy = resolveAction.isSubmitting || isPending;

  const clientStroops = xlmToStroops(clientAmount);
  const freelancerStroops = xlmToStroops(freelancerAmount);
  const totalStroops = BigInt(milestone.amount);
  let splitError: string | undefined;
  if (splitTouched && outcomeKind === "Split") {
    if (clientAmount.trim().length === 0 || freelancerAmount.trim().length === 0) {
      splitError = "Enter both split amounts.";
    } else if (clientStroops === null || freelancerStroops === null) {
      splitError = "Enter valid XLM amounts with up to 7 decimal places.";
    } else if (BigInt(clientStroops) < BigInt(0) || BigInt(freelancerStroops) < BigInt(0)) {
      splitError = "Split amounts cannot be negative.";
    } else if (BigInt(clientStroops) + BigInt(freelancerStroops) !== totalStroops) {
      splitError = `Split amounts must add up to ${formatXlm(milestone.amount)}.`;
    }
  }
  const splitValid =
    outcomeKind !== "Split" ||
    (clientStroops !== null &&
      freelancerStroops !== null &&
      BigInt(clientStroops) >= BigInt(0) &&
      BigInt(freelancerStroops) >= BigInt(0) &&
      BigInt(clientStroops) + BigInt(freelancerStroops) === totalStroops);

  const handleResolve = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSplitTouched(true);
    if (!canResolve || isBusy || !splitValid) {
      return;
    }
    let outcome: DisputeOutcome;
    if (outcomeKind === "Release") {
      outcome = { kind: "Release" };
    } else if (outcomeKind === "Refund") {
      outcome = { kind: "Refund" };
    } else {
      if (clientStroops === null || freelancerStroops === null) {
        return;
      }
      outcome = {
        kind: "Split",
        clientAmount: clientStroops,
        freelancerAmount: freelancerStroops,
      };
    }
    const result = await resolveAction.resolve(
      agreement.id,
      index,
      outcome,
      agreement,
      milestone,
    );
    if (result?.status === "confirmed") {
      await onConfirmed();
    }
  };

  const splitEvenly = () => {
    const half = totalStroops / BigInt(2);
    const client = half;
    const freelancer = totalStroops - half;
    setClientAmount(stroopsToXlm(client.toString()) ?? "");
    setFreelancerAmount(stroopsToXlm(freelancer.toString()) ?? "");
    setSplitTouched(true);
  };

  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      <p className="text-sm font-semibold text-ink">Dispute</p>

      {disputeLoading ? (
        <p className="text-xs leading-5 text-ink-muted">Loading dispute details…</p>
      ) : dispute ? (
        <dl className="space-y-2">
          <DetailRow label="Opened by" value={shortenAddress(dispute.opener)} />
          <DetailRow
            label="Reason hash"
            value={shortenAddress(dispute.reasonHash, { leading: 10, trailing: 8 })}
          />
          <DetailRow label="Opened at" value={formatTimestamp(dispute.openedAt)} />
          <DetailRow label="Resolved" value={dispute.resolved ? "Yes" : "No"} />
        </dl>
      ) : disputeError ? (
        <p className="text-xs leading-5 text-ink-muted">{disputeError}</p>
      ) : (
        <p className="text-xs leading-5 text-ink-muted">
          No dispute record was found for this milestone.
        </p>
      )}

      {canResolve && milestone.status === "Disputed" ? (
        <form className="space-y-3" onSubmit={handleResolve} noValidate>
          <p className="text-xs leading-5 text-ink-muted">
            As the resolver, choose how to settle this milestone. The contract
            pays the selected outcome on-chain. This cannot be undone.
          </p>
          <div className="space-y-1.5">
            <label
              htmlFor={`dispute-${index}-outcome`}
              className="text-sm font-medium text-ink"
            >
              Outcome
            </label>
            <select
              id={`dispute-${index}-outcome`}
              value={outcomeKind}
              onChange={(event) => setOutcomeKind(event.target.value as OutcomeKind)}
              disabled={isBusy}
              className="h-11 w-full rounded-control border border-line-strong bg-surface-strong px-3.5 text-sm text-ink shadow-control outline-none focus-visible:border-cobalt focus-visible:ring-2 focus-visible:ring-cobalt/20 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-ink-muted"
            >
              <option value="Release">Release to freelancer</option>
              <option value="Refund">Refund to client</option>
              <option value="Split">Split</option>
            </select>
          </div>

          {outcomeKind === "Split" ? (
            <div className="space-y-3">
              <Input
                id={`dispute-${index}-client-amount`}
                label="Client refund amount (XLM)"
                value={clientAmount}
                onChange={(event) => {
                  setClientAmount(event.target.value);
                  setSplitTouched(true);
                }}
                placeholder="e.g. 0.50"
                inputMode="decimal"
                disabled={isBusy}
                error={splitError}
                hint={`Milestone amount is ${formatXlm(milestone.amount)}.`}
              />
              <Input
                id={`dispute-${index}-freelancer-amount`}
                label="Freelancer payment amount (XLM)"
                value={freelancerAmount}
                onChange={(event) => {
                  setFreelancerAmount(event.target.value);
                  setSplitTouched(true);
                }}
                placeholder="e.g. 0.50"
                inputMode="decimal"
                disabled={isBusy}
                error={splitError}
              />
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={splitEvenly}
                  disabled={isBusy}
                >
                  Split evenly
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={isBusy || !splitValid}>
              {resolveAction.isSubmitting
                ? "Resolving dispute…"
                : "Resolve dispute"}
            </Button>
          </div>
        </form>
      ) : null}

      {resolveAction.error ? (
        <div
          role="alert"
          className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger"
        >
          <p className="font-semibold">
            {resolveAction.errorType
              ? (errorTitleByType[resolveAction.errorType] ??
                "Could not resolve dispute")
              : "Could not resolve dispute"}
          </p>
          <p>{resolveAction.error}</p>
          {resolveAction.errorHash ? (
            <p className="break-all font-mono">
              Transaction hash: {resolveAction.errorHash}
            </p>
          ) : null}
        </div>
      ) : null}

      {resolveAction.result?.status === "pending" ? (
        <div className="space-y-1 rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
          <p className="font-semibold">Resolution pending</p>
          <p>{resolveAction.result.message}</p>
          <p className="break-all font-mono">
            Transaction hash: {resolveAction.result.hash}
          </p>
        </div>
      ) : null}

      {resolveAction.result?.status === "failed" ? (
        <div className="space-y-1 rounded-control border border-danger-border bg-danger-soft p-3 text-xs leading-5 text-danger">
          <p className="font-semibold">Resolution failed</p>
          <p>{resolveAction.result.message}</p>
          <p className="break-all font-mono">
            Transaction hash: {resolveAction.result.hash}
          </p>
        </div>
      ) : null}

      {resolveAction.result?.status === "confirmed" ? (
        <div className="space-y-1 rounded-control border border-emerald-border bg-emerald-soft p-3 text-xs leading-5 text-emerald">
          <p className="font-semibold">Dispute resolved</p>
          <p className="break-all font-mono">
            Transaction hash: {resolveAction.result.hash}
          </p>
        </div>
      ) : null}
    </div>
  );
}
