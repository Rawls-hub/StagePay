import type { rpc } from "@stellar/stellar-sdk";

import type {
  AgreementDiscoveryRecord,
  AgreementId,
} from "@/types/agreement";

import {
  AgreementStorageError,
  getAgreementStorageScope,
  loadAgreementDiscovery,
  recordFromEvent,
  setLastScannedLedger,
  upsertAgreementDiscoveryRecords,
  type AgreementStorageOptions,
  type AgreementStorageWriteReason,
} from "./agreement-storage";
import {
  discoverAgreements,
  parseAgreementId,
  validateAgreementId,
  type AgreementDiscoveryResult,
  type AgreementValidationResult,
  type RejectedAgreementEvent,
} from "./agreements";
import { getLatestLedgerInfo, getNetworkHealth } from "./soroban";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type AgreementDiscoveryStorageFailureReason =
  | "unavailable"
  | "mismatched"
  | "corrupt"
  | "outdated"
  | "invalid_scope"
  | "invalid_record"
  | "write_failed";

export type AgreementDiscoverySyncOptions = AgreementStorageOptions & {
  server?: rpc.Server;
  limit?: number;
};

export type AgreementManualImportOptions = AgreementStorageOptions & {
  server?: rpc.Server;
};

export type AgreementDiscoverySyncResult =
  | {
      status: "synced";
      fromLedger: number;
      toLedger: number;
      lastScannedLedger: number;
      discoveredRecords: AgreementDiscoveryRecord[];
      storedRecords: AgreementDiscoveryRecord[];
      rejectedEvents: RejectedAgreementEvent[];
    }
  | {
      status: "up_to_date";
      fromLedger: number;
      toLedger: number;
      lastScannedLedger: number | null;
      discoveredRecords: AgreementDiscoveryRecord[];
      storedRecords: AgreementDiscoveryRecord[];
      rejectedEvents: RejectedAgreementEvent[];
    }
  | {
      status: "partial_scan";
      fromLedger: number;
      toLedger: number;
      lastScannedLedger: number | null;
      discoveredRecords: AgreementDiscoveryRecord[];
      storedRecords: AgreementDiscoveryRecord[];
      rejectedEvents: RejectedAgreementEvent[];
      message: string;
    }
  | { status: "rpc_error"; message: string; cause?: unknown }
  | {
      status: "storage_error";
      reason: AgreementDiscoveryStorageFailureReason;
      message: string;
    }
  | { status: "capacity_exceeded"; message: string };

export type AgreementManualImportResult =
  | {
      status: "imported";
      id: AgreementId;
      record: AgreementDiscoveryRecord;
      records: AgreementDiscoveryRecord[];
      merged: boolean;
    }
  | { status: "invalid_id"; message: string }
  | { status: "not_found"; id: AgreementId; message: string }
  | { status: "rpc_error"; message: string; cause?: unknown }
  | {
      status: "storage_error";
      reason: AgreementDiscoveryStorageFailureReason;
      message: string;
    }
  | { status: "capacity_exceeded"; message: string };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type StorageFailure = {
  status: "storage_error";
  reason: AgreementDiscoveryStorageFailureReason;
  message: string;
};

type CapacityFailure = {
  status: "capacity_exceeded";
  message: string;
};

type RpcFailure = {
  status: "rpc_error";
  message: string;
  cause?: unknown;
};

function makeReadOptions(
  options: AgreementStorageOptions,
): AgreementStorageOptions {
  return {
    ...(options.storage !== undefined ? { storage: options.storage } : {}),
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
  };
}

function makeWriteOptions(
  options: AgreementStorageOptions,
  timestamp: string,
): AgreementStorageOptions {
  return {
    ...makeReadOptions(options),
    now: () => timestamp,
  };
}

function resolveNow(now?: () => string): string {
  if (now !== undefined) {
    try {
      const value = now();
      if (typeof value === "string") {
        return value;
      }
    } catch {
      // Fall back to the real clock below.
    }
  }
  return new Date().toISOString();
}

function fromLoadFailure(
  status: "unavailable" | "corrupt" | "outdated" | "mismatched",
  message: string,
): StorageFailure {
  return { status: "storage_error", reason: status, message };
}

function fromWriteFailure(result: {
  reason: AgreementStorageWriteReason;
  message: string;
}): StorageFailure | CapacityFailure {
  if (result.reason === "capacity_exceeded") {
    return { status: "capacity_exceeded", message: result.message };
  }
  return {
    status: "storage_error",
    reason: result.reason,
    message: result.message,
  };
}

function fromRpcError(error: unknown): RpcFailure {
  return {
    status: "rpc_error",
    message:
      error instanceof Error && error.message.length > 0
        ? error.message
        : "Soroban RPC request failed.",
    cause: error,
  };
}

function validateExplicitScope(
  scope: AgreementStorageOptions["scope"],
): StorageFailure | null {
  if (scope === undefined) {
    return null;
  }

  let configured: ReturnType<typeof getAgreementStorageScope>;
  try {
    configured = getAgreementStorageScope();
  } catch {
    return {
      status: "storage_error",
      reason: "invalid_scope",
      message: "The configured agreement storage scope could not be validated.",
    };
  }

  if (
    scope.contractId !== configured.contractId ||
    scope.networkPassphrase !== configured.networkPassphrase
  ) {
    return {
      status: "storage_error",
      reason: "mismatched",
      message:
        "Agreement storage scope does not match the configured contract ID and network passphrase.",
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Discovery synchronization
// ---------------------------------------------------------------------------

/**
 * Synchronize agreement discovery records from contract events.
 *
 * The saved `lastScannedLedger` is used as the next inclusive scan start.
 * The scan end is the latest ledger + 1 (exclusive). The start is clamped to
 * the oldest ledger still available in RPC retention. The cursor is advanced
 * to the exclusive end only after event scanning, record upsert, and cursor
 * persistence all succeed, and only when the scan returned no rejected events.
 */
export async function syncAgreementDiscovery(
  options: AgreementDiscoverySyncOptions = {},
): Promise<AgreementDiscoverySyncResult> {
  const scopeFailure = validateExplicitScope(options.scope);
  if (scopeFailure !== null) {
    return scopeFailure;
  }

  const readOptions = makeReadOptions(options);
  const loaded = loadAgreementDiscovery(readOptions);
  if (loaded.status !== "ok" && loaded.status !== "empty") {
    return fromLoadFailure(loaded.status, loaded.message);
  }

  const existingRecords =
    loaded.status === "ok" ? loaded.data.agreements : [];
  const savedCursor =
    loaded.status === "ok" ? loaded.data.lastScannedLedger : null;

  let latestLedger: number;
  let oldestRetainedLedger: number;
  try {
    const [latestInfo, health] = await Promise.all([
      getLatestLedgerInfo(options.server),
      getNetworkHealth(options.server),
    ]);
    latestLedger = latestInfo.sequence;
    oldestRetainedLedger = Math.max(1, health.oldestLedger);
    if (
      !Number.isSafeInteger(latestLedger) ||
      latestLedger <= 0 ||
      oldestRetainedLedger > latestLedger
    ) {
      return {
        status: "rpc_error",
        message: "Soroban RPC returned an invalid ledger retention range.",
      };
    }
  } catch (error) {
    return fromRpcError(error);
  }

  const toLedger = latestLedger + 1;
  if (!Number.isSafeInteger(toLedger)) {
    return {
      status: "rpc_error",
      message: "Soroban RPC latest ledger is outside the safe integer range.",
    };
  }

  const fromLedger = Math.max(
    savedCursor ?? oldestRetainedLedger,
    oldestRetainedLedger,
  );

  if (fromLedger >= toLedger) {
    return {
      status: "up_to_date",
      fromLedger,
      toLedger,
      lastScannedLedger: savedCursor,
      discoveredRecords: [],
      storedRecords: existingRecords,
      rejectedEvents: [],
    };
  }

  let discovery: AgreementDiscoveryResult;
  try {
    discovery = await discoverAgreements({
      fromLedger,
      toLedger,
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
      ...(options.server !== undefined ? { server: options.server } : {}),
    });
  } catch (error) {
    return fromRpcError(error);
  }

  const discoveredAt = resolveNow(options.now);
  let incomingRecords: AgreementDiscoveryRecord[];
  try {
    incomingRecords = discovery.agreements.map((event) =>
      recordFromEvent(event, discoveredAt, options.scope),
    );
  } catch (error) {
    if (error instanceof AgreementStorageError) {
      return {
        status: "storage_error",
        reason: "invalid_record",
        message: error.message,
      };
    }
    throw error;
  }

  const writeOptions = makeWriteOptions(options, discoveredAt);
  const upserted = upsertAgreementDiscoveryRecords(
    incomingRecords,
    writeOptions,
  );
  if (!upserted.ok) {
    return fromWriteFailure(upserted);
  }

  if (discovery.rejectedEvents.length > 0) {
    return {
      status: "partial_scan",
      fromLedger,
      toLedger,
      lastScannedLedger: savedCursor,
      discoveredRecords: incomingRecords,
      storedRecords: upserted.data.agreements,
      rejectedEvents: discovery.rejectedEvents,
      message: `Agreement scan encountered ${discovery.rejectedEvents.length} rejected event(s). The scan cursor was not advanced.`,
    };
  }

  const cursorSaved = setLastScannedLedger(toLedger, writeOptions);
  if (!cursorSaved.ok) {
    return fromWriteFailure(cursorSaved);
  }

  return {
    status: "synced",
    fromLedger,
    toLedger,
    lastScannedLedger: toLedger,
    discoveredRecords: incomingRecords,
    storedRecords: cursorSaved.data.agreements,
    rejectedEvents: discovery.rejectedEvents,
  };
}

// ---------------------------------------------------------------------------
// Manual import
// ---------------------------------------------------------------------------

/**
 * Validate an agreement ID against the deployed contract and store it as a
 * manual discovery record. Existing event or manual records for the same ID
 * are merged by the storage service, not duplicated.
 */
export async function importAgreementId(
  rawId: string,
  options: AgreementManualImportOptions = {},
): Promise<AgreementManualImportResult> {
  let id: AgreementId;
  try {
    id = parseAgreementId(rawId);
  } catch (error) {
    return {
      status: "invalid_id",
      message:
        error instanceof Error && error.message.length > 0
          ? error.message
          : "Agreement ID is invalid.",
    };
  }

  const scopeFailure = validateExplicitScope(options.scope);
  if (scopeFailure !== null) {
    return scopeFailure;
  }

  const loaded = loadAgreementDiscovery(makeReadOptions(options));
  if (loaded.status !== "ok" && loaded.status !== "empty") {
    return fromLoadFailure(loaded.status, loaded.message);
  }

  const existingRecord =
    loaded.status === "ok"
      ? loaded.data.agreements.find((record) => record.id === id)
      : undefined;

  let validation: AgreementValidationResult;
  try {
    validation = await validateAgreementId(id, options.server);
  } catch (error) {
    return fromRpcError(error);
  }

  if (!validation.exists) {
    return {
      status: "not_found",
      id: validation.id,
      message: `Agreement ${validation.id} was not found on the deployed contract.`,
    };
  }

  const discoveredAt = resolveNow(options.now);
  const manualRecord: AgreementDiscoveryRecord = {
    id: validation.id,
    source: "manual",
    discoveredAt,
  };

  const written = upsertAgreementDiscoveryRecords(
    [manualRecord],
    makeWriteOptions(options, discoveredAt),
  );
  if (!written.ok) {
    return fromWriteFailure(written);
  }

  const storedRecord = written.data.agreements.find(
    (record) => record.id === validation.id,
  );
  if (storedRecord === undefined) {
    return {
      status: "storage_error",
      reason: "invalid_record",
      message: "Imported agreement record was not found in stored data.",
    };
  }

  return {
    status: "imported",
    id: validation.id,
    record: storedRecord,
    records: written.data.agreements,
    merged: existingRecord !== undefined,
  };
}
