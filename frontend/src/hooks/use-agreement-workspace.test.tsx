import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AgreementDiscoveryRecord,
} from "@/types/agreement";
import type { RejectedAgreementEvent } from "@/services/agreements";

import { loadAgreementDiscovery } from "@/services/agreement-storage";
import { useAgreementWorkspace } from "./use-agreement-workspace";
import {
  syncAgreementDiscovery,
  importAgreementId,
} from "@/services/agreement-discovery-sync";

vi.mock("@/services/agreement-storage", () => ({
  loadAgreementDiscovery: vi.fn(),
  getAgreementStorageScope: vi.fn(() => ({
    contractId: "CSCOPE",
    networkPassphrase: "Test SDF Network ; September 2015",
  })),
}));

vi.mock("@/services/agreement-discovery-sync", () => ({
  syncAgreementDiscovery: vi.fn(),
  importAgreementId: vi.fn(),
}));

const mockLoad = vi.mocked(loadAgreementDiscovery);
const mockSync = vi.mocked(syncAgreementDiscovery);
const mockImport = vi.mocked(importAgreementId);

const RECORD: AgreementDiscoveryRecord = {
  id: "1",
  source: "event",
  discoveredAt: "2026-12-26T10:00:00.000Z",
  ledger: 450,
  eventId: "event-1",
};

const STORAGE_OK = {
  status: "ok" as const,
  data: {
    version: 1 as const,
    contractId: "CSCOPE",
    networkPassphrase: "Test SDF Network ; September 2015",
    agreements: [RECORD],
    lastScannedLedger: 500,
    updatedAt: "2026-12-26T10:00:00.000Z",
  },
  rejectedRecords: 0,
};

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAgreementWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoad.mockReturnValue({ status: "empty", data: null, message: "No stored agreement data was found." });
    mockSync.mockResolvedValue({
      status: "up_to_date",
      fromLedger: 1,
      toLedger: 2,
      lastScannedLedger: null,
      discoveredRecords: [],
      storedRecords: [],
      rejectedEvents: [],
    });
    mockImport.mockResolvedValue({
      status: "invalid_id",
      message: "Agreement ID is invalid.",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("initial load", () => {
    it("loads empty storage without syncing", async () => {
      mockLoad.mockReturnValue({ status: "empty", data: null, message: "No stored agreement data was found." });
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.records).toEqual([]);
      expect(result.current.lastScannedLedger).toBeNull();
      expect(result.current.updatedAt).toBeNull();
      expect(result.current.storageStatus).toBe("empty");
      expect(result.current.isPartial).toBe(false);
      expect(mockSync).not.toHaveBeenCalled();
      expect(mockImport).not.toHaveBeenCalled();
    });

    it("loads existing records and cursor", async () => {
      mockLoad.mockReturnValue(STORAGE_OK);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.records).toEqual([RECORD]);
      expect(result.current.lastScannedLedger).toBe(500);
      expect(result.current.updatedAt).toBe("2026-12-26T10:00:00.000Z");
      expect(result.current.storageStatus).toBe("ok");
    });

    it("maps all six storage statuses", async () => {
      const statuses = ["ok", "empty", "unavailable", "corrupt", "outdated", "mismatched"] as const;
      for (const status of statuses) {
        mockLoad.mockReturnValue(
          status === "ok"
            ? STORAGE_OK
            : { status, data: null, message: `${status} message` },
        );
        const { result } = renderHook(() => useAgreementWorkspace());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.storageStatus).toBe(status);
        if (status !== "ok" && status !== "empty") {
          expect(result.current.error).toBe(`${status} message`);
        }
      }
    });

    it("does not sync on mount", async () => {
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockSync).not.toHaveBeenCalled();
    });
  });

  describe("sync", () => {
    it("handles synced and reloads storage", async () => {
      mockLoad.mockReturnValue({ status: "empty", data: null, message: "empty" });
      const syncedResult = {
        status: "synced" as const,
        fromLedger: 1,
        toLedger: 2,
        lastScannedLedger: 2,
        discoveredRecords: [RECORD],
        storedRecords: [RECORD],
        rejectedEvents: [] as RejectedAgreementEvent[],
      };
      mockSync.mockResolvedValue(syncedResult);

      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      mockLoad.mockReturnValue(STORAGE_OK);

      await act(async () => {
        await result.current.sync();
      });

      expect(mockSync).toHaveBeenCalledTimes(1);
      expect(result.current.lastResult).toEqual(syncedResult);
      expect(result.current.isPartial).toBe(false);
      expect(result.current.rejectedEvents).toEqual([]);
      expect(result.current.records).toEqual([RECORD]);
      expect(result.current.isSyncing).toBe(false);
      expect(result.current.isBusy).toBe(false);
    });

    it("handles up_to_date", async () => {
      const upToDate = {
        status: "up_to_date" as const,
        fromLedger: 5,
        toLedger: 6,
        lastScannedLedger: 5 as number | null,
        discoveredRecords: [],
        storedRecords: [],
        rejectedEvents: [] as RejectedAgreementEvent[],
      };
      mockSync.mockResolvedValue(upToDate);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });

      expect(result.current.lastResult).toEqual(upToDate);
      expect(result.current.isPartial).toBe(false);
    });

    it("handles partial_scan with rejected events and unchanged cursor", async () => {
      const rejected: RejectedAgreementEvent = {
        eventId: "bad-event",
        ledger: 475,
        error: new Error("bad") as unknown as RejectedAgreementEvent["error"],
      };
      const partial = {
        status: "partial_scan" as const,
        fromLedger: 300,
        toLedger: 501,
        lastScannedLedger: 300 as number | null,
        discoveredRecords: [RECORD],
        storedRecords: [RECORD],
        rejectedEvents: [rejected],
        message: "partial",
      };
      mockSync.mockResolvedValue(partial);

      mockLoad.mockReturnValue({
        status: "ok",
        data: {
          ...STORAGE_OK.data,
          lastScannedLedger: 300,
        },
        rejectedRecords: 0,
      });

      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });

      expect(result.current.isPartial).toBe(true);
      expect(result.current.rejectedEvents).toHaveLength(1);
      expect(result.current.lastScannedLedger).toBe(300);
      expect(result.current.lastResult).toEqual(partial);
    });

    it("handles rpc_error", async () => {
      const rpcErr = { status: "rpc_error" as const, message: "rpc failed" };
      mockSync.mockResolvedValue(rpcErr);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });

      expect(result.current.error).toBe("rpc failed");
      expect(result.current.lastResult).toEqual(rpcErr);
      expect(result.current.isPartial).toBe(false);
    });

    it("handles storage_error", async () => {
      const storageErr = {
        status: "storage_error" as const,
        reason: "corrupt" as const,
        message: "corrupt storage",
      };
      mockSync.mockResolvedValue(storageErr);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });

      expect(result.current.error).toBe("corrupt storage");
      expect(result.current.lastResult).toEqual(storageErr);
    });

    it("handles capacity_exceeded", async () => {
      const cap = { status: "capacity_exceeded" as const, message: "full" };
      mockSync.mockResolvedValue(cap);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });

      expect(result.current.error).toBe("full");
      expect(result.current.lastResult).toEqual(cap);
    });

    it("handles thrown exception", async () => {
      mockSync.mockRejectedValue(new Error("boom"));
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });

      expect(result.current.error).toBe("boom");
      expect(result.current.isSyncing).toBe(false);
      expect(result.current.isBusy).toBe(false);
    });
  });

  describe("import", () => {
    it("handles successful new import", async () => {
      const imported = {
        status: "imported" as const,
        id: "42",
        record: { id: "42", source: "manual" as const, discoveredAt: "2026-12-26T10:00:00.000Z" },
        records: [{ id: "42", source: "manual" as const, discoveredAt: "2026-12-26T10:00:00.000Z" }],
        merged: false,
      };
      mockImport.mockResolvedValue(imported);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      mockLoad.mockReturnValue(STORAGE_OK);

      await act(async () => {
        await result.current.importId("42");
      });

      expect(mockImport).toHaveBeenCalledWith("42");
      expect(result.current.lastResult).toEqual(imported);
      expect(result.current.error).toBeNull();
      expect(result.current.isImporting).toBe(false);
      expect(result.current.isBusy).toBe(false);
    });

    it("handles merged import", async () => {
      const merged = {
        status: "imported" as const,
        id: "7",
        record: { id: "7", source: "event+manual" as const, discoveredAt: "2026-12-25T10:00:00.000Z" },
        records: [{ id: "7", source: "event+manual" as const, discoveredAt: "2026-12-25T10:00:00.000Z" }],
        merged: true,
      };
      mockImport.mockResolvedValue(merged);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.importId("7");
      });

      expect(result.current.lastResult).toEqual(merged);
    });

    it("handles invalid_id", async () => {
      const invalid = { status: "invalid_id" as const, message: "bad id" };
      mockImport.mockResolvedValue(invalid);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.importId("abc");
      });

      expect(result.current.error).toBe("bad id");
      expect(result.current.lastResult).toEqual(invalid);
    });

    it("handles not_found", async () => {
      const notFound = { status: "not_found" as const, id: "7", message: "not found" };
      mockImport.mockResolvedValue(notFound);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.importId("7");
      });

      expect(result.current.error).toBe("not found");
      expect(result.current.lastResult).toEqual(notFound);
    });

    it("handles rpc_error", async () => {
      const rpcErr = { status: "rpc_error" as const, message: "timeout" };
      mockImport.mockResolvedValue(rpcErr);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.importId("7");
      });

      expect(result.current.error).toBe("timeout");
    });

    it("handles storage_error", async () => {
      const storageErr = { status: "storage_error" as const, reason: "unavailable" as const, message: "no storage" };
      mockImport.mockResolvedValue(storageErr);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.importId("7");
      });

      expect(result.current.error).toBe("no storage");
    });

    it("handles capacity_exceeded", async () => {
      const cap = { status: "capacity_exceeded" as const, message: "full" };
      mockImport.mockResolvedValue(cap);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.importId("7");
      });

      expect(result.current.error).toBe("full");
    });

    it("handles thrown exception", async () => {
      mockImport.mockRejectedValue(new Error("boom2"));
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.importId("7");
      });

      expect(result.current.error).toBe("boom2");
      expect(result.current.isImporting).toBe(false);
      expect(result.current.isBusy).toBe(false);
    });
  });

  describe("concurrency and lifecycle", () => {
    it("sync blocks another sync", async () => {
      const deferred = makeDeferred<ReturnType<typeof mockSync> extends Promise<infer U> ? U : never>();
      mockSync.mockReturnValue(deferred.promise as never);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      let firstPromise: Promise<unknown> | undefined;
      act(() => {
        firstPromise = result.current.sync();
      });
      // ensure sync started
      await waitFor(() => expect(result.current.isSyncing).toBe(true));

      const second = await result.current.sync();
      expect(second).toBeNull();
      expect(mockSync).toHaveBeenCalledTimes(1);

      await act(async () => {
        deferred.resolve({
          status: "up_to_date",
          fromLedger: 1,
          toLedger: 2,
          lastScannedLedger: null,
          discoveredRecords: [],
          storedRecords: [],
          rejectedEvents: [],
        });
        await firstPromise;
      });
      await waitFor(() => expect(result.current.isSyncing).toBe(false));
    });

    it("sync blocks import", async () => {
      const deferred = makeDeferred<Awaited<ReturnType<typeof mockSync>>>();
      mockSync.mockReturnValue(deferred.promise as never);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      act(() => {
        void result.current.sync();
      });
      await waitFor(() => expect(result.current.isSyncing).toBe(true));

      const imp = await result.current.importId("7");
      expect(imp).toBeNull();
      expect(mockImport).not.toHaveBeenCalled();

      await act(async () => {
        deferred.resolve({
          status: "up_to_date",
          fromLedger: 1,
          toLedger: 2,
          lastScannedLedger: null,
          discoveredRecords: [],
          storedRecords: [],
          rejectedEvents: [],
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await waitFor(() => expect(result.current.isSyncing).toBe(false));
    });

    it("import blocks sync", async () => {
      const deferred = makeDeferred<Awaited<ReturnType<typeof mockImport>>>();
      mockImport.mockReturnValue(deferred.promise as never);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      act(() => {
        void result.current.importId("7");
      });
      await waitFor(() => expect(result.current.isImporting).toBe(true));

      const s = await result.current.sync();
      expect(s).toBeNull();
      expect(mockSync).not.toHaveBeenCalled();

      await act(async () => {
        deferred.resolve({
          status: "invalid_id",
          message: "bad",
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await waitFor(() => expect(result.current.isImporting).toBe(false));
    });

    it("refresh while busy is skipped", async () => {
      const deferred = makeDeferred<Awaited<ReturnType<typeof mockSync>>>();
      mockSync.mockReturnValue(deferred.promise as never);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      const loadCallsBefore = mockLoad.mock.calls.length;

      act(() => {
        void result.current.sync();
      });
      await waitFor(() => expect(result.current.isSyncing).toBe(true));

      await result.current.refresh();
      // no additional load call while busy
      expect(mockLoad.mock.calls.length).toBe(loadCallsBefore);

      await act(async () => {
        deferred.resolve({
          status: "up_to_date",
          fromLedger: 1,
          toLedger: 2,
          lastScannedLedger: null,
          discoveredRecords: [],
          storedRecords: [],
          rejectedEvents: [],
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await waitFor(() => expect(result.current.isSyncing).toBe(false));
    });

    it("unmount during operation does not update state", async () => {
      const deferred = makeDeferred<Awaited<ReturnType<typeof mockSync>>>();
      mockSync.mockReturnValue(deferred.promise as never);
      const { result, unmount } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      act(() => {
        void result.current.sync();
      });
      await waitFor(() => expect(result.current.isSyncing).toBe(true));

      unmount();

      deferred.resolve({
        status: "synced",
        fromLedger: 1,
        toLedger: 2,
        lastScannedLedger: 2,
        discoveredRecords: [],
        storedRecords: [],
        rejectedEvents: [],
      });

      // allow microtasks
      await new Promise((r) => setTimeout(r, 50));
      // no assertion on state after unmount; just ensure no throw
    });

    it("failed storage reload preserves previously loaded records", async () => {
      mockLoad.mockReturnValue(STORAGE_OK);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.records).toEqual([RECORD]);

      const syncRes = {
        status: "synced" as const,
        fromLedger: 1,
        toLedger: 2,
        lastScannedLedger: 2,
        discoveredRecords: [],
        storedRecords: [],
        rejectedEvents: [] as RejectedAgreementEvent[],
      };
      mockSync.mockResolvedValue(syncRes);

      // make reload fail
      mockLoad.mockImplementation(() => {
        throw new Error("storage blocked");
      });

      await act(async () => {
        await result.current.sync();
      });

      // records preserved
      expect(result.current.records).toEqual([RECORD]);
      expect(result.current.error).toBe("storage blocked");
    });

    it("clearError does not erase records or results", async () => {
      mockLoad.mockReturnValue(STORAGE_OK);
      const syncRes = {
        status: "rpc_error" as const,
        message: "rpc failed",
      };
      mockSync.mockResolvedValue(syncRes);
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });
      expect(result.current.error).toBe("rpc failed");

      act(() => {
        result.current.clearError();
      });
      expect(result.current.error).toBeNull();
      expect(result.current.records).toEqual([RECORD]);
      expect(result.current.lastResult).toEqual(syncRes);
    });

    it("releases lock after success, returned failure and thrown exception", async () => {
      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      // success path
      mockSync.mockResolvedValue({
        status: "up_to_date",
        fromLedger: 1,
        toLedger: 2,
        lastScannedLedger: null,
        discoveredRecords: [],
        storedRecords: [],
        rejectedEvents: [],
      });
      await act(async () => {
        await result.current.sync();
      });
      expect(result.current.isBusy).toBe(false);

      // returned failure path
      mockSync.mockResolvedValue({ status: "rpc_error", message: "x" });
      await act(async () => {
        await result.current.sync();
      });
      expect(result.current.isBusy).toBe(false);

      // thrown exception path
      mockSync.mockRejectedValue(new Error("boom"));
      await act(async () => {
        await result.current.sync();
      });
      expect(result.current.isBusy).toBe(false);
    });
  });

  describe("partial-scan cleanup", () => {
    it("successful import clears stale partial state and rejected events", async () => {
      const rejected: RejectedAgreementEvent = {
        eventId: "bad-event",
        ledger: 475,
        error: new Error("bad") as unknown as RejectedAgreementEvent["error"],
      };
      const partial = {
        status: "partial_scan" as const,
        fromLedger: 300,
        toLedger: 501,
        lastScannedLedger: 300 as number | null,
        discoveredRecords: [RECORD],
        storedRecords: [RECORD],
        rejectedEvents: [rejected],
        message: "partial",
      };
      mockSync.mockResolvedValue(partial);
      mockLoad.mockReturnValue({
        status: "ok",
        data: { ...STORAGE_OK.data, lastScannedLedger: 300 },
        rejectedRecords: 0,
      });

      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });
      expect(result.current.isPartial).toBe(true);
      expect(result.current.rejectedEvents).toHaveLength(1);

      const imported = {
        status: "imported" as const,
        id: "42",
        record: { id: "42", source: "manual" as const, discoveredAt: "2026-12-26T10:00:00.000Z" },
        records: [{ id: "42", source: "manual" as const, discoveredAt: "2026-12-26T10:00:00.000Z" }],
        merged: false,
      };
      mockImport.mockResolvedValue(imported);
      mockLoad.mockReturnValue(STORAGE_OK);

      await act(async () => {
        await result.current.importId("42");
      });

      expect(result.current.isPartial).toBe(false);
      expect(result.current.rejectedEvents).toEqual([]);
      expect(result.current.records).toEqual([RECORD]);
      expect(result.current.lastScannedLedger).toBe(500);
      expect(result.current.lastResult).toEqual(imported);
    });

    it("thrown sync exception clears stale partial state without erasing result", async () => {
      const rejected: RejectedAgreementEvent = {
        eventId: "bad-event",
        ledger: 475,
        error: new Error("bad") as unknown as RejectedAgreementEvent["error"],
      };
      const partial = {
        status: "partial_scan" as const,
        fromLedger: 300,
        toLedger: 501,
        lastScannedLedger: 300 as number | null,
        discoveredRecords: [RECORD],
        storedRecords: [RECORD],
        rejectedEvents: [rejected],
        message: "partial",
      };
      mockSync.mockResolvedValueOnce(partial);
      mockLoad.mockReturnValue({
        status: "ok",
        data: { ...STORAGE_OK.data, lastScannedLedger: 300 },
        rejectedRecords: 0,
      });

      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });
      expect(result.current.isPartial).toBe(true);

      mockSync.mockRejectedValueOnce(new Error("boom"));
      await act(async () => {
        await result.current.sync();
      });

      expect(result.current.isPartial).toBe(false);
      expect(result.current.rejectedEvents).toEqual([]);
      expect(result.current.error).toBe("boom");
      expect(result.current.lastResult).toEqual(partial);
      expect(result.current.records).toEqual([RECORD]);
      expect(result.current.lastScannedLedger).toBe(300);
    });

    it("genuine partial_scan preserves rejected events", async () => {
      const rejected: RejectedAgreementEvent = {
        eventId: "bad-event",
        ledger: 475,
        error: new Error("bad") as unknown as RejectedAgreementEvent["error"],
      };
      const partial = {
        status: "partial_scan" as const,
        fromLedger: 300,
        toLedger: 501,
        lastScannedLedger: 300 as number | null,
        discoveredRecords: [RECORD],
        storedRecords: [RECORD],
        rejectedEvents: [rejected],
        message: "partial",
      };
      mockSync.mockResolvedValue(partial);
      mockLoad.mockReturnValue({
        status: "ok",
        data: { ...STORAGE_OK.data, lastScannedLedger: 300 },
        rejectedRecords: 0,
      });

      const { result } = renderHook(() => useAgreementWorkspace());
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sync();
      });

      expect(result.current.isPartial).toBe(true);
      expect(result.current.rejectedEvents).toHaveLength(1);
      expect(result.current.lastScannedLedger).toBe(300);
    });
  });
});