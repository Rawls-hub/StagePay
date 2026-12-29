"use client";

import { useState } from "react";

import { useAgreementWorkspace } from "@/hooks/use-agreement-workspace";
import type { AgreementWorkspace as AgreementWorkspaceType } from "@/hooks/use-agreement-workspace";

import { AgreementDetail } from "./agreement-detail";
import { AgreementList } from "./agreement-list";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { Input } from "@/components/ui/input";
import { SectionHeading } from "@/components/ui/section-heading";

export function AgreementWorkspace({
  workspace: workspaceProp,
}: {
  workspace?: AgreementWorkspaceType;
}) {
  const hookWorkspace = useAgreementWorkspace();
  const workspace = workspaceProp ?? hookWorkspace;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importValue, setImportValue] = useState("");

  const handleSync = async () => {
    if (workspace.isBusy) {
      return;
    }
    await workspace.sync();
  };

  const handleImport = async () => {
    if (workspace.isBusy || importValue.trim().length === 0) {
      return;
    }
    const result = await workspace.importId(importValue);
    if (result?.status === "imported") {
      setSelectedId(result.id);
      setImportValue("");
    }
  };

  const storageMessage =
    workspace.storageStatus === "ok"
      ? null
      : workspace.error ??
        "Agreement storage is unavailable for this browser or network.";

  return (
    <section className="space-y-5">
      <SectionHeading
        eyebrow="Agreements"
        title="Agreement workspace"
        description="Sync agreements from on-chain events, or import an agreement ID. Agreement data is read live from the Stellar Testnet contract."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {workspace.isPartial ? (
              <Badge tone="warning">Partial scan</Badge>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleSync()}
              disabled={workspace.isBusy}
            >
              {workspace.isSyncing ? "Syncing…" : "Sync"}
            </Button>
          </div>
        }
      />

      {workspace.isLoading ? (
        <Card>
          <CardContent>
            <p className="text-sm text-ink-muted">Loading stored agreements…</p>
          </CardContent>
        </Card>
      ) : null}

      {!workspace.isLoading && workspace.storageStatus !== "ok" && workspace.storageStatus !== "empty" ? (
        <Card>
          <CardContent className="space-y-2">
            <p className="text-sm font-medium text-danger">
              Storage unavailable
            </p>
            <p className="text-xs leading-5 text-ink-muted">{storageMessage}</p>
          </CardContent>
        </Card>
      ) : null}

      {!workspace.isLoading && workspace.error && workspace.storageStatus === "ok" ? (
        <Card>
          <CardContent>
            <p className="text-xs leading-5 text-danger">{workspace.error}</p>
          </CardContent>
        </Card>
      ) : null}

      {workspace.isPartial && workspace.rejectedEvents.length > 0 ? (
        <Card>
          <CardContent className="space-y-2">
            <p className="text-sm font-medium text-amber">
              Some events were rejected
            </p>
            <p className="text-xs leading-5 text-ink-muted">
              {workspace.rejectedEvents.length} event(s) could not be decoded.
              The scan cursor was not advanced.
            </p>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)]">
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Agreements</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-4">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="import-agreement-id"
                label="Import agreement ID"
                value={importValue}
                onChange={(event) => setImportValue(event.target.value)}
                placeholder="e.g. 3"
                disabled={workspace.isBusy}
              />
              <div className="flex items-end">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleImport()}
                  disabled={workspace.isBusy || importValue.trim().length === 0}
                >
                  {workspace.isImporting ? "Importing…" : "Import"}
                </Button>
              </div>
            </div>

            <p className="text-xs leading-5 text-ink-muted">
              Try the verified demo: import ID <span className="font-mono font-semibold text-ink">3</span>{" "}
              to view Agreement #3 (Milestone 1 Released, 0.5 XLM in escrow).
            </p>

            {workspace.lastResult?.status === "invalid_id" ? (
              <p className="text-xs text-danger">{workspace.lastResult.message}</p>
            ) : null}
            {workspace.lastResult?.status === "not_found" ? (
              <p className="text-xs text-danger">{workspace.lastResult.message}</p>
            ) : null}
            {workspace.lastResult?.status === "storage_error" ||
            workspace.lastResult?.status === "rpc_error" ||
            workspace.lastResult?.status === "capacity_exceeded" ? (
              <p className="text-xs text-danger">{workspace.lastResult.message}</p>
            ) : null}

            <AgreementList
              records={workspace.records}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          </CardContent>
        </Card>

        <AgreementDetail selectedId={selectedId} />
      </div>

    </section>
  );
}