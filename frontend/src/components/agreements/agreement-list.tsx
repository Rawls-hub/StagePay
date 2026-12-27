"use client";

import type { AgreementDiscoveryRecord } from "@/types/agreement";

import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";

type AgreementListProps = {
  records: AgreementDiscoveryRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

function sourceLabel(source: AgreementDiscoveryRecord["source"]): string {
  if (source === "event") {
    return "Discovered";
  }
  if (source === "manual") {
    return "Imported";
  }
  return "Discovered + imported";
}

function sourceTone(
  source: AgreementDiscoveryRecord["source"],
): "info" | "neutral" | "success" {
  if (source === "event") {
    return "info";
  }
  if (source === "manual") {
    return "neutral";
  }
  return "success";
}

export function AgreementList({
  records,
  selectedId,
  onSelect,
}: AgreementListProps) {
  if (records.length === 0) {
    return (
      <EmptyState
        title="No agreements yet"
        description="Sync contract events or import an agreement ID to populate this workspace."
      />
    );
  }

  return (
    <ul className="space-y-2">
      {records.map((record) => {
        const isSelected = record.id === selectedId;

        return (
          <li key={record.id}>
            <button
              type="button"
              onClick={() => onSelect(record.id)}
              aria-pressed={isSelected}
              className={cn(
                "flex w-full items-start justify-between gap-3 rounded-control border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
                isSelected
                  ? "border-ink bg-surface shadow-control"
                  : "border-line bg-surface hover:border-line-strong",
              )}
            >
              <div className="min-w-0">
                <p className="truncate font-mono text-sm font-semibold text-ink">
                  {record.id}
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  {record.summary
                    ? `${record.summary.client.slice(0, 8)}... to ${record.summary.freelancer.slice(0, 8)}...`
                    : "No summary stored"}
                </p>
              </div>
              <Badge tone={sourceTone(record.source)} dot={false}>
                {sourceLabel(record.source)}
              </Badge>
            </button>
          </li>
        );
      })}
    </ul>
  );
}