import { StrKey } from "@stellar/stellar-sdk";

import type { ContractId } from "@/types/agreement";

import { getAgreementStorageScope } from "./agreement-storage";

export const PENDING_CREATE_AGREEMENT_STORAGE_KEY =
  "stagepay:pending-create-agreement:v1";

export type PendingCreateAgreementRecord = {
  version: 1;
  contractId: ContractId;
  networkPassphrase: string;
  hash: string;
  createdAt: string;
  client?: string;
};

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
};

export type PendingCreateAgreementScope = {
  contractId: ContractId;
  networkPassphrase: string;
};

export type PendingCreateAgreementLoadResult =
  | {
      status: "ok";
      record: PendingCreateAgreementRecord;
    }
  | {
      status: "empty" | "unavailable" | "invalid" | "mismatched";
      record: null;
      message: string;
    };

export type PendingCreateAgreementSaveResult =
  | { ok: true; record: PendingCreateAgreementRecord }
  | { ok: false; reason: string; message: string };

export type PendingCreateAgreementClearResult =
  | { ok: true; removed: boolean }
  | { ok: false; reason: string; message: string };

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isValidContractId(value: unknown): value is ContractId {
  return typeof value === "string" && StrKey.isValidContract(value);
}

const TRANSACTION_HASH_PATTERN = /^[0-9a-fA-F]{64}$/;

function isValidHash(value: unknown): value is string {
  return typeof value === "string" && TRANSACTION_HASH_PATTERN.test(value);
}

function isValidIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    ISO_TIMESTAMP_PATTERN.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function resolveScope(
  scope?: PendingCreateAgreementScope,
): PendingCreateAgreementScope | null {
  if (scope !== undefined) {
    if (
      !isValidContractId(scope.contractId) ||
      typeof scope.networkPassphrase !== "string" ||
      scope.networkPassphrase.trim().length === 0
    ) {
      return null;
    }
    return {
      contractId: scope.contractId,
      networkPassphrase: scope.networkPassphrase,
    };
  }
  try {
    const agreementScope = getAgreementStorageScope();
    return {
      contractId: agreementScope.contractId,
      networkPassphrase: agreementScope.networkPassphrase,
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

function parseRecord(value: unknown): PendingCreateAgreementRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value.version !== 1) {
    return null;
  }
  if (!isValidContractId(value.contractId)) {
    return null;
  }
  if (
    typeof value.networkPassphrase !== "string" ||
    value.networkPassphrase.trim().length === 0
  ) {
    return null;
  }
  if (!isValidHash(value.hash)) {
    return null;
  }
  if (!isValidIsoTimestamp(value.createdAt)) {
    return null;
  }
  if (value.client !== undefined) {
    if (
      typeof value.client !== "string" ||
      !StrKey.isValidEd25519PublicKey(value.client)
    ) {
      return null;
    }
  }
  return {
    version: 1,
    contractId: value.contractId,
    networkPassphrase: value.networkPassphrase,
    hash: value.hash.toLowerCase(),
    createdAt: value.createdAt,
    ...(value.client !== undefined ? { client: value.client } : {}),
  };
}

export function loadPendingCreateAgreement(options: {
  storage?: StorageLike | null;
  scope?: PendingCreateAgreementScope;
} = {}): PendingCreateAgreementLoadResult {
  const scope = resolveScope(options.scope);
  if (scope === null) {
    return {
      status: "unavailable",
      record: null,
      message: "Pending transaction storage scope is not valid.",
    };
  }
  const storage = resolveStorage(options.storage);
  if (storage === null) {
    return {
      status: "unavailable",
      record: null,
      message: "Browser storage is not available.",
    };
  }

  let raw: string | null;
  try {
    raw = storage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY);
  } catch {
    return {
      status: "unavailable",
      record: null,
      message: "Could not read pending transaction storage.",
    };
  }
  if (raw === null || raw === undefined) {
    return { status: "empty", record: null, message: "No pending transaction was found." };
  }
  if (typeof raw !== "string") {
    return {
      status: "invalid",
      record: null,
      message: "Stored pending transaction data is not a string.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      status: "invalid",
      record: null,
      message: "Stored pending transaction data is not valid JSON.",
    };
  }

  const record = parseRecord(parsed);
  if (record === null) {
    return {
      status: "invalid",
      record: null,
      message: "Stored pending transaction data is invalid.",
    };
  }
  if (
    record.contractId !== scope.contractId ||
    record.networkPassphrase !== scope.networkPassphrase
  ) {
    return {
      status: "mismatched",
      record: null,
      message: "Stored pending transaction belongs to a different contract or network.",
    };
  }

  return { status: "ok", record };
}

export function savePendingCreateAgreement(
  record: PendingCreateAgreementRecord,
  options: {
    storage?: StorageLike | null;
    scope?: PendingCreateAgreementScope;
  } = {},
): PendingCreateAgreementSaveResult {
  const scope = resolveScope(options.scope);
  if (scope === null) {
    return {
      ok: false,
      reason: "invalid_scope",
      message: "Pending transaction storage scope is not valid.",
    };
  }
  const storage = resolveStorage(options.storage);
  if (storage === null) {
    return {
      ok: false,
      reason: "unavailable",
      message: "Browser storage is not available.",
    };
  }

  const valid = parseRecord(record);
  if (valid === null) {
    return {
      ok: false,
      reason: "invalid_record",
      message: "Pending transaction record is invalid.",
    };
  }
  if (
    typeof valid.client !== "string" ||
    !StrKey.isValidEd25519PublicKey(valid.client)
  ) {
    return {
      ok: false,
      reason: "invalid_record",
      message: "Pending transaction owner is not a valid Stellar public key.",
    };
  }
  if (
    valid.contractId !== scope.contractId ||
    valid.networkPassphrase !== scope.networkPassphrase
  ) {
    return {
      ok: false,
      reason: "invalid_scope",
      message: "Pending transaction record does not match the active scope.",
    };
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(valid);
  } catch {
    return {
      ok: false,
      reason: "write_failed",
      message: "Could not serialize the pending transaction.",
    };
  }
  try {
    storage.setItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY, serialized);
  } catch {
    return {
      ok: false,
      reason: "write_failed",
      message: "Could not write the pending transaction to browser storage.",
    };
  }
  return { ok: true, record: valid };
}

export function clearPendingCreateAgreement(options: {
  storage?: StorageLike | null;
  scope?: PendingCreateAgreementScope;
  expectedHash?: string;
} = {}): PendingCreateAgreementClearResult {
  const expectedHash = options.expectedHash;

  if (expectedHash !== undefined && !isValidHash(expectedHash)) {
    return {
      ok: false,
      reason: "invalid_hash",
      message: "Expected transaction hash is not a valid 64-character hexadecimal hash.",
    };
  }

  const scope = resolveScope(options.scope);
  if (scope === null) {
    return {
      ok: false,
      reason: "invalid_scope",
      message: "Pending transaction storage scope is not valid.",
    };
  }
  const storage = resolveStorage(options.storage);
  if (storage === null) {
    return {
      ok: false,
      reason: "unavailable",
      message: "Browser storage is not available.",
    };
  }

  const existing = loadPendingCreateAgreement({ storage, scope });
  if (existing.status === "empty") {
    return { ok: true, removed: false };
  }
  if (existing.status === "mismatched") {
    return {
      ok: false,
      reason: "mismatched",
      message: existing.message,
    };
  }
  if (existing.status !== "ok") {
    // When an exact hash is required, preserve corrupt or invalid data.
    if (expectedHash !== undefined) {
      return {
        ok: false,
        reason: "invalid_record",
        message: "Stored pending transaction data is invalid.",
      };
    }
    // Remove corrupt or invalid data for the active scope anyway.
    if (typeof storage.removeItem === "function") {
      try {
        storage.removeItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY);
      } catch {
        return {
          ok: false,
          reason: "remove_failed",
          message: "Could not remove pending transaction data.",
        };
      }
    }
    return { ok: true, removed: true };
  }

  if (
    expectedHash !== undefined &&
    existing.status === "ok" &&
    existing.record.hash !== expectedHash.toLowerCase()
  ) {
    return {
      ok: false,
      reason: "hash_mismatch",
      message: "Stored pending transaction hash does not match the expected hash.",
    };
  }

  if (typeof storage.removeItem !== "function") {
    return {
      ok: false,
      reason: "remove_failed",
      message: "Browser storage cannot remove pending transaction data.",
    };
  }
  try {
    storage.removeItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY);
  } catch {
    return {
      ok: false,
      reason: "remove_failed",
      message: "Could not remove pending transaction data.",
    };
  }
  return { ok: true, removed: true };
}