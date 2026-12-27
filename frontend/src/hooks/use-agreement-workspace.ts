"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type {
  AgreementDiscoveryRecord,
} from "@/types/agreement";
import type { RejectedAgreementEvent } from "@/services/agreements";
import {
  loadAgreementDiscovery,
  type AgreementStorageLoadResult,
} from "@/services/agreement-storage";
import {
  syncAgreementDiscovery,
  importAgreementId,
  type AgreementDiscoverySyncResult,
  type AgreementManualImportResult,
} from "@/services/agreement-discovery-sync";

export type AgreementWorkspaceOperationResult =
  | AgreementDiscoverySyncResult
  | AgreementManualImportResult;

export type AgreementWorkspaceStorageStatus =
  AgreementStorageLoadResult["status"];

export interface AgreementWorkspaceState {
  records: AgreementDiscoveryRecord[];
  lastScannedLedger: number | null;
  updatedAt: string | null;
  storageStatus: AgreementWorkspaceStorageStatus;
  isLoading: boolean;
  isSyncing: boolean;
  isImporting: boolean;
  isBusy: boolean;
  error: string | null;
  lastResult: AgreementWorkspaceOperationResult | null;
  rejectedEvents: RejectedAgreementEvent[];
  isPartial: boolean;
}

export interface AgreementWorkspaceActions {
  load: () => Promise<void>;
  refresh: () => Promise<void>;
  sync: () => Promise<AgreementWorkspaceOperationResult | null>;
  importId: (rawId: string) => Promise<AgreementWorkspaceOperationResult | null>;
  clearError: () => void;
}

export type AgreementWorkspace = AgreementWorkspaceState & AgreementWorkspaceActions;

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "An unexpected error occurred.";
}

export function useAgreementWorkspace(): AgreementWorkspace {
  const [records, setRecords] = useState<AgreementDiscoveryRecord[]>([]);
  const [lastScannedLedger, setLastScannedLedger] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [storageStatus, setStorageStatus] =
    useState<AgreementWorkspaceStorageStatus>("empty");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] =
    useState<AgreementWorkspaceOperationResult | null>(null);
  const [rejectedEvents, setRejectedEvents] = useState<RejectedAgreementEvent[]>(
    [],
  );
  const [isPartial, setIsPartial] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(true);
  const busyRef = useRef<boolean>(false);

  const applyLoadResult = useCallback(
    (result: AgreementStorageLoadResult) => {
      if (!mountedRef.current) {
        return;
      }
      if (result.status === "ok") {
        setRecords(result.data.agreements);
        setLastScannedLedger(result.data.lastScannedLedger);
        setUpdatedAt(result.data.updatedAt);
        setStorageStatus("ok");
      } else if (result.status === "empty") {
        setRecords([]);
        setLastScannedLedger(null);
        setUpdatedAt(null);
        setStorageStatus("empty");
      } else {
        // unavailable, corrupt, outdated, mismatched: preserve loaded records.
        setStorageStatus(result.status);
        setError(result.message);
      }
    },
    [],
  );

  const applyLoad = useCallback(async () => {
    if (!mountedRef.current) {
      return;
    }
    setIsLoading(true);
    try {
      const result = loadAgreementDiscovery();
      applyLoadResult(result);
    } catch (caught) {
      if (mountedRef.current) {
        setError(toErrorMessage(caught));
      }
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [applyLoadResult]);

  const refresh = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    await applyLoad();
  }, [applyLoad]);

  const load = refresh;

  const sync = useCallback(async () => {
    if (busyRef.current) {
      return null;
    }
    busyRef.current = true;
    if (mountedRef.current) {
      setIsSyncing(true);
      setIsBusy(true);
      setError(null);
    }
    let result: AgreementDiscoverySyncResult | null = null;
    try {
      try {
        result = await syncAgreementDiscovery();
      } catch (caught) {
        if (mountedRef.current) {
          setError(toErrorMessage(caught));
          setIsPartial(false);
          setRejectedEvents([]);
        }
      }
      if (mountedRef.current && result !== null) {
        setLastResult(result);
        if (result.status === "partial_scan") {
          setIsPartial(true);
          setRejectedEvents(result.rejectedEvents);
        } else if (
          result.status === "synced" ||
          result.status === "up_to_date"
        ) {
          setIsPartial(false);
          setRejectedEvents(result.rejectedEvents);
          setError(null);
        } else {
          setIsPartial(false);
          setRejectedEvents([]);
          setError(result.message);
        }
      }
    } finally {
      if (mountedRef.current) {
        await applyLoad();
        setIsSyncing(false);
        setIsBusy(false);
      }
      busyRef.current = false;
    }
    return result;
  }, [applyLoad]);

  const importId = useCallback(
    async (rawId: string) => {
      if (busyRef.current) {
        return null;
      }
      busyRef.current = true;
      if (mountedRef.current) {
        setIsImporting(true);
        setIsBusy(true);
        setError(null);
      }
      let result: AgreementManualImportResult | null = null;
      try {
        try {
          result = await importAgreementId(rawId);
        } catch (caught) {
          if (mountedRef.current) {
            setError(toErrorMessage(caught));
            setIsPartial(false);
            setRejectedEvents([]);
          }
        }
        if (mountedRef.current && result !== null) {
          setLastResult(result);
          if (result.status === "imported") {
            setIsPartial(false);
            setRejectedEvents([]);
            setError(null);
          } else {
            setIsPartial(false);
            setError(result.message);
          }
        }
      } finally {
        if (mountedRef.current) {
          await applyLoad();
          setIsImporting(false);
          setIsBusy(false);
        }
        busyRef.current = false;
      }
      return result;
    },
    [applyLoad],
  );

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(() => {
      void applyLoad();
    }, 0);
    return () => {
      clearTimeout(timer);
      mountedRef.current = false;
    };
  }, [applyLoad]);

  return {
    records,
    lastScannedLedger,
    updatedAt,
    storageStatus,
    isLoading,
    isSyncing,
    isImporting,
    isBusy,
    error,
    lastResult,
    rejectedEvents,
    isPartial,
    load,
    refresh,
    sync,
    importId,
    clearError,
  };
}