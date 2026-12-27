import { StrKey } from "@stellar/stellar-sdk";

import { getStellarConfig } from "@/lib/stellar-config";
import type {
  AgreementCreatedEvent,
  AgreementCreatedSummary,
  AgreementDiscoveryRecord,
  AgreementDiscoverySource,
  AgreementDiscoveryStorage,
  AgreementId,
  ContractId,
} from "@/types/agreement";

import { parseAgreementId } from "./agreements";

export const AGREEMENT_STORAGE_KEY = "stagepay:agreement-discovery:v1";
export const MAX_STORED_AGREEMENTS = 500;

const I128_MAX = BigInt("170141183460469231731687303715884105727");
const MAX_I128_DIGITS = 39;
const DECIMAL_DIGITS_PATTERN = /^\d+$/;
const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
};

export type AgreementStorageScope = {
  contractId: ContractId;
  networkPassphrase: string;
};

export type AgreementStorageOptions = {
  storage?: StorageLike | null;
  scope?: AgreementStorageScope;
  now?: () => string;
};

export type AgreementStorageLoadResult =
  | {
      status: "ok";
      data: AgreementDiscoveryStorage;
      rejectedRecords: number;
    }
  | {
      status: "empty" | "unavailable" | "corrupt" | "outdated" | "mismatched";
      data: null;
      message: string;
    };

export type AgreementStorageWriteReason =
  | "unavailable"
  | "mismatched"
  | "invalid_scope"
  | "invalid_record"
  | "capacity_exceeded"
  | "write_failed";

export type AgreementStorageWriteResult =
  | { ok: true; data: AgreementDiscoveryStorage; rejectedRecords: number }
  | { ok: false; reason: AgreementStorageWriteReason; message: string };

export type AgreementStorageClearReason =
  | "empty"
  | "invalid_scope"
  | "unavailable"
  | "corrupt"
  | "outdated"
  | "mismatched"
  | "remove_failed";

export type AgreementStorageClearResult =
  | { ok: true; removed: true; scope: AgreementStorageScope }
  | {
      ok: false;
      reason: AgreementStorageClearReason;
      message: string;
      storedScope?: AgreementStorageScope;
    };

export type AgreementStorageClearOptions = {
  storage?: StorageLike | null;
  scope: AgreementStorageScope;
};

export type AgreementStorageStoredScopeClearOptions = {
  storage?: StorageLike | null;
  expectedStoredScope: AgreementStorageScope;
};

export class AgreementStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgreementStorageError";
  }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_TIMESTAMP_PATTERN.test(value)) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

function isValidSource(value: unknown): value is AgreementDiscoverySource {
  return value === "event" || value === "manual" || value === "event+manual";
}

function isValidContractId(value: unknown): value is ContractId {
  return typeof value === "string" && StrKey.isValidContract(value);
}

function isStellarAddress(value: unknown): value is string {
  return typeof value === "string" && StrKey.isValidEd25519PublicKey(value);
}

function isPositiveI128Decimal(value: unknown): value is string {
  if (typeof value !== "string" || !DECIMAL_DIGITS_PATTERN.test(value)) {
    return false;
  }
  const digits = value.replace(/^0+(?=\d)/, "");
  if (digits.length > MAX_I128_DIGITS) {
    return false;
  }
  try {
    const amount = BigInt(digits);
    return amount > BigInt(0) && amount <= I128_MAX;
  } catch {
    return false;
  }
}

function parseSummary(value: unknown): AgreementCreatedSummary | null {
  if (!isRecord(value)) {
    return null;
  }
  const { client, freelancer, totalAmount } = value;
  if (
    !isStellarAddress(client) ||
    !isStellarAddress(freelancer) ||
    !isPositiveI128Decimal(totalAmount)
  ) {
    return null;
  }
  return { client, freelancer, totalAmount };
}

function parseDiscoveryRecord(value: unknown): AgreementDiscoveryRecord | null {
  if (!isRecord(value)) {
    return null;
  }

  let id: AgreementId;
  try {
    id = parseAgreementId(value.id as string);
  } catch {
    return null;
  }

  const { source, discoveredAt, ledger, eventId, summary } = value;
  if (!isValidSource(source) || !isIsoTimestamp(discoveredAt)) {
    return null;
  }

  const record: AgreementDiscoveryRecord = { id, source, discoveredAt };

  if (ledger !== undefined) {
    if (!isNonNegativeSafeInteger(ledger)) {
      return null;
    }
    record.ledger = ledger;
  }

  if (eventId !== undefined) {
    if (typeof eventId !== "string" || eventId.trim().length === 0) {
      return null;
    }
    record.eventId = eventId;
  }

  if (summary !== undefined) {
    const parsedSummary = parseSummary(summary);
    if (parsedSummary === null) {
      return null;
    }
    record.summary = parsedSummary;
  }

  return record;
}

// ---------------------------------------------------------------------------
// Scope, storage and timing resolution
// ---------------------------------------------------------------------------

export function getAgreementStorageScope(): AgreementStorageScope {
  const config = getStellarConfig();
  return {
    contractId: config.contractId,
    networkPassphrase: config.networkPassphrase,
  };
}

function isValidScope(scope: AgreementStorageScope): boolean {
  return (
    isValidContractId(scope.contractId) &&
    typeof scope.networkPassphrase === "string" &&
    scope.networkPassphrase.trim().length > 0
  );
}

function resolveScope(
  scope?: AgreementStorageScope,
): AgreementStorageScope | null {
  try {
    if (scope !== undefined) {
      if (!isValidScope(scope)) {
        return null;
      }
      return {
        contractId: scope.contractId,
        networkPassphrase: scope.networkPassphrase,
      };
    }
    return getAgreementStorageScope();
  } catch {
    return null;
  }
}

function resolveRequiredScope(
  scope: AgreementStorageScope | undefined,
): AgreementStorageScope | null {
  if (scope === undefined) {
    return null;
  }
  try {
    if (!isValidScope(scope)) {
      return null;
    }
    return {
      contractId: scope.contractId,
      networkPassphrase: scope.networkPassphrase,
    };
  } catch {
    return null;
  }
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage === null) {
    return null;
  }
  if (storage !== undefined) {
    if (
      typeof storage.getItem !== "function" ||
      typeof storage.setItem !== "function"
    ) {
      return null;
    }
    return storage;
  }
  try {
    const candidate = (globalThis as { localStorage?: unknown }).localStorage;
    if (!isRecord(candidate)) {
      return null;
    }
    if (
      typeof candidate.getItem !== "function" ||
      typeof candidate.setItem !== "function"
    ) {
      return null;
    }
    return candidate as unknown as StorageLike;
  } catch {
    return null;
  }
}

function resolveNow(now?: () => string): string {
  if (now !== undefined) {
    try {
      const value = now();
      if (isIsoTimestamp(value)) {
        return value;
      }
    } catch {
      // Fall back to the real clock below.
    }
  }
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Deduplication and merging
// ---------------------------------------------------------------------------

function cloneRecord(record: AgreementDiscoveryRecord): AgreementDiscoveryRecord {
  const copy: AgreementDiscoveryRecord = {
    id: record.id,
    source: record.source,
    discoveredAt: record.discoveredAt,
  };
  if (record.ledger !== undefined) {
    copy.ledger = record.ledger;
  }
  if (record.eventId !== undefined) {
    copy.eventId = record.eventId;
  }
  if (record.summary !== undefined) {
    copy.summary = { ...record.summary };
  }
  return copy;
}

function mergeSources(
  first: AgreementDiscoverySource,
  second: AgreementDiscoverySource,
): AgreementDiscoverySource {
  if (first === second) {
    return first;
  }
  if (first === "event+manual" || second === "event+manual") {
    return "event+manual";
  }
  if (
    (first === "event" && second === "manual") ||
    (first === "manual" && second === "event")
  ) {
    return "event+manual";
  }
  return first;
}

function earliestTimestamp(first: string, second: string): string {
  return Date.parse(second) < Date.parse(first) ? second : first;
}

function mergeRecords(
  existing: AgreementDiscoveryRecord,
  incoming: AgreementDiscoveryRecord,
): AgreementDiscoveryRecord {
  const merged: AgreementDiscoveryRecord = {
    id: existing.id,
    source: mergeSources(existing.source, incoming.source),
    discoveredAt: earliestTimestamp(
      existing.discoveredAt,
      incoming.discoveredAt,
    ),
  };

  const ledger = existing.ledger ?? incoming.ledger;
  if (ledger !== undefined) {
    merged.ledger = ledger;
  }

  const eventId = existing.eventId ?? incoming.eventId;
  if (eventId !== undefined) {
    merged.eventId = eventId;
  }

  const existingIsEvent = existing.source !== "manual";
  const incomingIsEvent = incoming.source !== "manual";
  let summary: AgreementCreatedSummary | undefined;
  if (existingIsEvent && existing.summary !== undefined) {
    summary = existing.summary;
  } else if (incomingIsEvent && incoming.summary !== undefined) {
    summary = incoming.summary;
  } else {
    summary = existing.summary ?? incoming.summary;
  }
  if (summary !== undefined) {
    merged.summary = { ...summary };
  }

  return merged;
}

function deduplicateRecords(
  records: AgreementDiscoveryRecord[],
): AgreementDiscoveryRecord[] {
  const byId = new Map<AgreementId, AgreementDiscoveryRecord>();
  for (const record of records) {
    const existing = byId.get(record.id);
    byId.set(record.id, existing ? mergeRecords(existing, record) : cloneRecord(record));
  }
  return Array.from(byId.values());
}

// ---------------------------------------------------------------------------
// Reading and parsing stored data
// ---------------------------------------------------------------------------

type ParsedStorageResult =
  | {
      status: "ok";
      data: AgreementDiscoveryStorage;
      rejectedRecords: number;
    }
  | { status: "corrupt" | "outdated"; message: string }
  | {
      status: "mismatched";
      message: string;
      storedScope: AgreementStorageScope;
    };

function parseStorageText(
  raw: string,
  scope: AgreementStorageScope,
): ParsedStorageResult {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {
      status: "corrupt",
      message: "Stored agreement data is not valid JSON.",
    };
  }

  if (!isRecord(value)) {
    return {
      status: "corrupt",
      message: "Stored agreement data is not an object.",
    };
  }

  const version = value.version;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return {
      status: "corrupt",
      message: "Stored agreement data has no valid version.",
    };
  }
  if (version !== 1) {
    return {
      status: "outdated",
      message: `Stored agreement data has unsupported version ${version}.`,
    };
  }

  const contractId = value.contractId;
  const networkPassphrase = value.networkPassphrase;
  if (
    !isValidContractId(contractId) ||
    typeof networkPassphrase !== "string" ||
    networkPassphrase.trim().length === 0
  ) {
    return {
      status: "corrupt",
      message: "Stored agreement data has an invalid scope.",
    };
  }
  if (
    contractId !== scope.contractId ||
    networkPassphrase !== scope.networkPassphrase
  ) {
    return {
      status: "mismatched",
      message:
        "Stored agreement data belongs to a different contract or network.",
      storedScope: { contractId, networkPassphrase },
    };
  }

  if (!Array.isArray(value.agreements)) {
    return {
      status: "corrupt",
      message: "Stored agreement data has no agreements list.",
    };
  }

  const lastScannedLedgerValue = value.lastScannedLedger;
  if (
    lastScannedLedgerValue !== null &&
    !isNonNegativeSafeInteger(lastScannedLedgerValue)
  ) {
    return {
      status: "corrupt",
      message: "Stored agreement data has an invalid last scanned ledger.",
    };
  }

  if (!isIsoTimestamp(value.updatedAt)) {
    return {
      status: "corrupt",
      message: "Stored agreement data has an invalid update time.",
    };
  }

  const validRecords: AgreementDiscoveryRecord[] = [];
  let rejectedRecords = 0;
  for (const item of value.agreements) {
    const record = parseDiscoveryRecord(item);
    if (record === null) {
      rejectedRecords += 1;
      continue;
    }
    validRecords.push(record);
  }

  const agreements = deduplicateRecords(validRecords);
  if (agreements.length > MAX_STORED_AGREEMENTS) {
    return {
      status: "corrupt",
      message: `Stored agreement data exceeds ${MAX_STORED_AGREEMENTS} agreements.`,
    };
  }

  return {
    status: "ok",
    data: {
      version: 1,
      contractId,
      networkPassphrase,
      agreements,
      lastScannedLedger: lastScannedLedgerValue as number | null,
      updatedAt: value.updatedAt,
    },
    rejectedRecords,
  };
}

type ExistingReadResult =
  | { status: "empty" }
  | {
      status: "ok";
      data: AgreementDiscoveryStorage;
      rejectedRecords: number;
    }
  | { status: "corrupt" | "outdated" | "unavailable"; message: string }
  | {
      status: "mismatched";
      message: string;
      storedScope: AgreementStorageScope;
    };

function readExisting(
  storage: StorageLike,
  scope: AgreementStorageScope,
): ExistingReadResult {
  let raw: unknown;
  try {
    raw = storage.getItem(AGREEMENT_STORAGE_KEY);
  } catch {
    return {
      status: "unavailable",
      message: "Could not read agreement storage.",
    };
  }
  if (raw === null || raw === undefined) {
    return { status: "empty" };
  }
  if (typeof raw !== "string") {
    return {
      status: "corrupt",
      message: "Stored agreement data is not a string.",
    };
  }
  const parsed = parseStorageText(raw, scope);
  if (parsed.status === "ok") {
    return {
      status: "ok",
      data: parsed.data,
      rejectedRecords: parsed.rejectedRecords,
    };
  }
  return parsed;
}

export function loadAgreementDiscovery(
  options: AgreementStorageOptions = {},
): AgreementStorageLoadResult {
  const scope = resolveScope(options.scope);
  if (scope === null) {
    return {
      status: "unavailable",
      data: null,
      message: "Agreement storage scope is not valid.",
    };
  }
  const storage = resolveStorage(options.storage);
  if (storage === null) {
    return {
      status: "unavailable",
      data: null,
      message: "Browser storage is not available.",
    };
  }

  const existing = readExisting(storage, scope);
  if (existing.status === "empty") {
    return {
      status: "empty",
      data: null,
      message: "No stored agreement data was found.",
    };
  }
  if (existing.status === "ok") {
    return {
      status: "ok",
      data: existing.data,
      rejectedRecords: existing.rejectedRecords,
    };
  }
  return {
    status: existing.status,
    data: null,
    message: existing.message,
  };
}

// ---------------------------------------------------------------------------
// Writing stored data
// ---------------------------------------------------------------------------

type WriteContext =
  | {
      ok: true;
      storage: StorageLike;
      scope: AgreementStorageScope;
      existing: AgreementDiscoveryStorage | null;
      rejectedRecords: number;
    }
  | { ok: false; result: AgreementStorageWriteResult };

function failWrite(
  reason: AgreementStorageWriteReason,
  message: string,
): AgreementStorageWriteResult {
  return { ok: false, reason, message };
}

function prepareWrite(options: AgreementStorageOptions): WriteContext {
  const scope = resolveScope(options.scope);
  if (scope === null) {
    return {
      ok: false,
      result: failWrite(
        "invalid_scope",
        "Agreement storage scope is not valid.",
      ),
    };
  }
  const storage = resolveStorage(options.storage);
  if (storage === null) {
    return {
      ok: false,
      result: failWrite("unavailable", "Browser storage is not available."),
    };
  }

  const existing = readExisting(storage, scope);
  if (existing.status === "mismatched") {
    return {
      ok: false,
      result: failWrite("mismatched", existing.message),
    };
  }
  if (existing.status === "unavailable") {
    return {
      ok: false,
      result: failWrite("unavailable", existing.message),
    };
  }
  if (existing.status === "ok") {
    return {
      ok: true,
      storage,
      scope,
      existing: existing.data,
      rejectedRecords: existing.rejectedRecords,
    };
  }
  return {
    ok: true,
    storage,
    scope,
    existing: null,
    rejectedRecords: 0,
  };
}

function writePayload(
  storage: StorageLike,
  data: AgreementDiscoveryStorage,
): AgreementStorageWriteResult {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(data);
  } catch {
    return failWrite("write_failed", "Could not serialize agreement data.");
  }
  if (typeof serialized !== "string") {
    return failWrite("write_failed", "Could not serialize agreement data.");
  }

  try {
    storage.setItem(AGREEMENT_STORAGE_KEY, serialized);
  } catch {
    return failWrite(
      "write_failed",
      "Could not write agreement data to browser storage.",
    );
  }
  return { ok: true, data, rejectedRecords: 0 };
}

function buildSavePayload(
  value: unknown,
  scope: AgreementStorageScope,
): { ok: true; data: AgreementDiscoveryStorage } | {
  ok: false;
  result: AgreementStorageWriteResult;
} {
  if (!isRecord(value)) {
    return {
      ok: false,
      result: failWrite(
        "invalid_record",
        "Agreement storage data must be an object.",
      ),
    };
  }
  if (value.version !== 1) {
    return {
      ok: false,
      result: failWrite(
        "invalid_record",
        "Agreement storage data must use version 1.",
      ),
    };
  }
  if (
    value.contractId !== scope.contractId ||
    value.networkPassphrase !== scope.networkPassphrase
  ) {
    return {
      ok: false,
      result: failWrite(
        "invalid_scope",
        "Agreement storage data does not match the active scope.",
      ),
    };
  }
  if (
    value.lastScannedLedger !== null &&
    !isNonNegativeSafeInteger(value.lastScannedLedger)
  ) {
    return {
      ok: false,
      result: failWrite(
        "invalid_record",
        "Agreement storage data has an invalid last scanned ledger.",
      ),
    };
  }
  if (!isIsoTimestamp(value.updatedAt)) {
    return {
      ok: false,
      result: failWrite(
        "invalid_record",
        "Agreement storage data has an invalid update time.",
      ),
    };
  }
  if (!Array.isArray(value.agreements)) {
    return {
      ok: false,
      result: failWrite(
        "invalid_record",
        "Agreement storage data has no agreements list.",
      ),
    };
  }

  const records: AgreementDiscoveryRecord[] = [];
  for (let index = 0; index < value.agreements.length; index += 1) {
    const record = parseDiscoveryRecord(value.agreements[index]);
    if (record === null) {
      return {
        ok: false,
        result: failWrite(
          "invalid_record",
          `Agreement record at index ${index} is invalid.`,
        ),
      };
    }
    records.push(record);
  }

  const agreements = deduplicateRecords(records);
  if (agreements.length > MAX_STORED_AGREEMENTS) {
    return {
      ok: false,
      result: failWrite(
        "capacity_exceeded",
        `Agreement storage cannot hold more than ${MAX_STORED_AGREEMENTS} agreements.`,
      ),
    };
  }

  return {
    ok: true,
    data: {
      version: 1,
      contractId: scope.contractId,
      networkPassphrase: scope.networkPassphrase,
      agreements,
      lastScannedLedger: value.lastScannedLedger,
      updatedAt: value.updatedAt,
    },
  };
}

export function saveAgreementDiscovery(
  data: AgreementDiscoveryStorage,
  options: AgreementStorageOptions = {},
): AgreementStorageWriteResult {
  const context = prepareWrite(options);
  if (!context.ok) {
    return context.result;
  }

  const payload = buildSavePayload(data, context.scope);
  if (!payload.ok) {
    return payload.result;
  }

  return writePayload(context.storage, payload.data);
}

export function upsertAgreementDiscoveryRecords(
  records: AgreementDiscoveryRecord[],
  options: AgreementStorageOptions = {},
): AgreementStorageWriteResult {
  const context = prepareWrite(options);
  if (!context.ok) {
    return context.result;
  }

  if (!Array.isArray(records)) {
    return failWrite("invalid_record", "Agreement records must be an array.");
  }

  const incoming: AgreementDiscoveryRecord[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = parseDiscoveryRecord(records[index]);
    if (record === null) {
      return failWrite(
        "invalid_record",
        `Agreement record at index ${index} is invalid.`,
      );
    }
    incoming.push(record);
  }

  const combined = deduplicateRecords([
    ...(context.existing?.agreements ?? []),
    ...incoming,
  ]);
  if (combined.length > MAX_STORED_AGREEMENTS) {
    return failWrite(
      "capacity_exceeded",
      `Agreement storage cannot hold more than ${MAX_STORED_AGREEMENTS} agreements.`,
    );
  }

  const data: AgreementDiscoveryStorage = {
    version: 1,
    contractId: context.scope.contractId,
    networkPassphrase: context.scope.networkPassphrase,
    agreements: combined,
    lastScannedLedger: context.existing?.lastScannedLedger ?? null,
    updatedAt: resolveNow(options.now),
  };

  const written = writePayload(context.storage, data);
  if (!written.ok) {
    return written;
  }
  return {
    ok: true,
    data: written.data,
    rejectedRecords: context.rejectedRecords,
  };
}

export function setLastScannedLedger(
  ledger: number | null,
  options: AgreementStorageOptions = {},
): AgreementStorageWriteResult {
  if (ledger !== null && !isNonNegativeSafeInteger(ledger)) {
    return failWrite(
      "invalid_record",
      "Last scanned ledger must be a safe non-negative integer or null.",
    );
  }

  const context = prepareWrite(options);
  if (!context.ok) {
    return context.result;
  }

  const data: AgreementDiscoveryStorage = {
    version: 1,
    contractId: context.scope.contractId,
    networkPassphrase: context.scope.networkPassphrase,
    agreements: context.existing?.agreements ?? [],
    lastScannedLedger: ledger,
    updatedAt: resolveNow(options.now),
  };

  const written = writePayload(context.storage, data);
  if (!written.ok) {
    return written;
  }
  return {
    ok: true,
    data: written.data,
    rejectedRecords: context.rejectedRecords,
  };
}

function failClear(
  reason: AgreementStorageClearReason,
  message: string,
  storedScope?: AgreementStorageScope,
): AgreementStorageClearResult {
  if (storedScope === undefined) {
    return { ok: false, reason, message };
  }
  return { ok: false, reason, message, storedScope };
}

function clearVerifiedScope(
  storage: StorageLike,
  expectedScope: AgreementStorageScope,
): AgreementStorageClearResult {
  const existing = readExisting(storage, expectedScope);
  if (existing.status === "empty") {
    return failClear("empty", "No stored agreement data was found.");
  }
  if (existing.status === "unavailable") {
    return failClear("unavailable", existing.message);
  }
  if (existing.status === "corrupt") {
    return failClear("corrupt", existing.message);
  }
  if (existing.status === "outdated") {
    return failClear("outdated", existing.message);
  }
  if (existing.status === "mismatched") {
    return failClear("mismatched", existing.message, existing.storedScope);
  }

  if (typeof storage.removeItem !== "function") {
    return failClear(
      "remove_failed",
      "Browser storage cannot remove agreement data.",
    );
  }
  try {
    storage.removeItem(AGREEMENT_STORAGE_KEY);
  } catch {
    return failClear(
      "remove_failed",
      "Could not remove agreement data from browser storage.",
    );
  }
  try {
    if (storage.getItem(AGREEMENT_STORAGE_KEY) !== null) {
      return failClear(
        "remove_failed",
        "Agreement data was not removed from browser storage.",
      );
    }
  } catch {
    return failClear(
      "remove_failed",
      "Could not confirm agreement data removal.",
    );
  }

  return { ok: true, removed: true, scope: expectedScope };
}

/**
 * Remove stored agreement data only when the stored scope exactly matches the
 * required expected scope.
 */
export function clearAgreementDiscovery(
  options: AgreementStorageClearOptions,
): AgreementStorageClearResult {
  const scope = resolveRequiredScope(options.scope);
  if (scope === null) {
    return failClear(
      "invalid_scope",
      "An explicit agreement storage scope is required.",
    );
  }
  const storage = resolveStorage(options.storage);
  if (storage === null) {
    return failClear("unavailable", "Browser storage is not available.");
  }
  return clearVerifiedScope(storage, scope);
}

/**
 * Remove stored agreement data only when it exactly matches the caller's
 * expected stored contract ID and network passphrase. This is the explicit
 * path for removing data from a different scope.
 */
export function clearAgreementDiscoveryForStoredScope(
  options: AgreementStorageStoredScopeClearOptions,
): AgreementStorageClearResult {
  const expectedScope = resolveRequiredScope(options.expectedStoredScope);
  if (expectedScope === null) {
    return failClear(
      "invalid_scope",
      "An explicit stored agreement storage scope is required.",
    );
  }
  const storage = resolveStorage(options.storage);
  if (storage === null) {
    return failClear("unavailable", "Browser storage is not available.");
  }
  return clearVerifiedScope(storage, expectedScope);
}

// ---------------------------------------------------------------------------
// Discovery event conversion
// ---------------------------------------------------------------------------

/**
 * Convert a decoded agreement_created event into a storage record.
 * Throws `AgreementStorageError` when the event is invalid or belongs to a
 * different contract than the active storage scope.
 */
export function recordFromEvent(
  event: AgreementCreatedEvent,
  discoveredAt: string = new Date().toISOString(),
  scope?: AgreementStorageScope,
): AgreementDiscoveryRecord {
  const resolvedScope = resolveScope(scope);
  if (resolvedScope === null) {
    throw new AgreementStorageError("Agreement storage scope is not valid.");
  }

  const raw: unknown = event;
  if (!isRecord(raw)) {
    throw new AgreementStorageError("Agreement event must be an object.");
  }

  const {
    contractId,
    eventId,
    ledger,
    agreementId,
    client,
    freelancer,
    totalAmount,
  } = raw;

  if (!isValidContractId(contractId)) {
    throw new AgreementStorageError(
      "Agreement event has an invalid contract ID.",
    );
  }
  if (contractId !== resolvedScope.contractId) {
    throw new AgreementStorageError(
      "Agreement event belongs to a different contract.",
    );
  }
  if (typeof eventId !== "string" || eventId.trim().length === 0) {
    throw new AgreementStorageError(
      "Agreement event has an invalid event ID.",
    );
  }
  if (!isNonNegativeSafeInteger(ledger)) {
    throw new AgreementStorageError(
      "Agreement event has an invalid ledger sequence.",
    );
  }
  if (!isIsoTimestamp(discoveredAt)) {
    throw new AgreementStorageError(
      "Agreement discovery time must be an ISO timestamp.",
    );
  }

  let id: AgreementId;
  try {
    id = parseAgreementId(agreementId as string);
  } catch {
    throw new AgreementStorageError(
      "Agreement event has an invalid agreement ID.",
    );
  }

  if (
    !isStellarAddress(client) ||
    !isStellarAddress(freelancer) ||
    !isPositiveI128Decimal(totalAmount)
  ) {
    throw new AgreementStorageError(
      "Agreement event has invalid summary values.",
    );
  }

  return {
    id,
    source: "event",
    discoveredAt,
    ledger,
    eventId,
    summary: { client, freelancer, totalAmount },
  };
}
