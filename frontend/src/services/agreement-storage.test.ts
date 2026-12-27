// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  AgreementCreatedEvent,
  AgreementDiscoveryRecord,
  AgreementDiscoveryStorage,
} from "@/types/agreement";

import {
  AGREEMENT_STORAGE_KEY,
  AgreementStorageError,
  MAX_STORED_AGREEMENTS,
  clearAgreementDiscovery,
  clearAgreementDiscoveryForStoredScope,
  getAgreementStorageScope,
  loadAgreementDiscovery,
  recordFromEvent,
  saveAgreementDiscovery,
  setLastScannedLedger,
  upsertAgreementDiscoveryRecords,
  type AgreementStorageOptions,
  type AgreementStorageScope,
  type StorageLike,
} from "./agreement-storage";

const TEST_CONTRACT_ID =
  "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const OTHER_CONTRACT_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TEST_PASSPHRASE = "Test SDF Network ; September 2015";
const OTHER_PASSPHRASE = "Public Global Stellar Network ; September 2015";
const TEST_RPC_URL = "https://soroban-testnet.stellar.org";
const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const NOW = "2026-12-26T10:00:00.000Z";
const EARLIER = "2026-12-25T10:00:00.000Z";
const LATER = "2026-12-27T10:00:00.000Z";
const I128_MAX = "170141183460469231731687303715884105727";

const SCOPE: AgreementStorageScope = {
  contractId: TEST_CONTRACT_ID,
  networkPassphrase: TEST_PASSPHRASE,
};

const OTHER_SCOPE: AgreementStorageScope = {
  contractId: OTHER_CONTRACT_ID,
  networkPassphrase: TEST_PASSPHRASE,
};

function makeFakeStorage(): {
  store: Map<string, string>;
  storage: StorageLike;
  getItem: ReturnType<typeof vi.fn>;
  setItem: ReturnType<typeof vi.fn>;
  removeItem: ReturnType<typeof vi.fn>;
} {
  const store = new Map<string, string>();
  const getItem = vi.fn((key: string): string | null =>
    store.has(key) ? (store.get(key) as string) : null,
  );
  const setItem = vi.fn((key: string, value: string): void => {
    store.set(key, value);
  });
  const removeItem = vi.fn((key: string): void => {
    store.delete(key);
  });
  const storage: StorageLike = { getItem, setItem, removeItem };
  return { store, storage, getItem, setItem, removeItem };
}

function seedStorage(store: Map<string, string>, value: unknown): void {
  store.set(
    AGREEMENT_STORAGE_KEY,
    typeof value === "string" ? value : JSON.stringify(value),
  );
}

function makeRecord(
  overrides: Partial<AgreementDiscoveryRecord> = {},
): AgreementDiscoveryRecord {
  return {
    id: "1",
    source: "event",
    discoveredAt: NOW,
    ledger: 100,
    eventId: "event-1",
    summary: {
      client: CLIENT,
      freelancer: FREELANCER,
      totalAmount: "10000000",
    },
    ...overrides,
  };
}

function makeStorageData(
  overrides: Partial<AgreementDiscoveryStorage> = {},
): AgreementDiscoveryStorage {
  return {
    version: 1,
    contractId: TEST_CONTRACT_ID,
    networkPassphrase: TEST_PASSPHRASE,
    agreements: [makeRecord()],
    lastScannedLedger: 500,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeEvent(
  overrides: Partial<AgreementCreatedEvent> = {},
): AgreementCreatedEvent {
  return {
    eventId: "event-1",
    contractId: TEST_CONTRACT_ID,
    ledger: 100,
    agreementId: "1",
    client: CLIENT,
    freelancer: FREELANCER,
    totalAmount: "10000000",
    ...overrides,
  };
}

describe("agreement storage service", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("returns empty for missing storage entry", () => {
    const fake = makeFakeStorage();

    const result = loadAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });

    expect(result.status).toBe("empty");
    expect(result.data).toBeNull();
  });

  it("saves and loads a valid scoped payload", () => {
    const fake = makeFakeStorage();
    const data = makeStorageData();

    const save = saveAgreementDiscovery(data, {
      storage: fake.storage,
      scope: SCOPE,
    });

    expect(save.ok).toBe(true);
    expect(fake.setItem).toHaveBeenCalledTimes(1);
    expect(fake.setItem.mock.calls[0][0]).toBe(AGREEMENT_STORAGE_KEY);

    const stored = JSON.parse(fake.store.get(AGREEMENT_STORAGE_KEY) ?? "");
    expect(stored.version).toBe(1);
    expect(stored.contractId).toBe(TEST_CONTRACT_ID);
    expect(stored.networkPassphrase).toBe(TEST_PASSPHRASE);
    expect(typeof stored.agreements[0].id).toBe("string");

    const loaded = loadAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(loaded).toEqual({
      status: "ok",
      data,
      rejectedRecords: 0,
    });
  });

  it("returns corrupt for invalid JSON and invalid envelopes", () => {
    const cases: unknown[] = [
      "{not-json",
      "null",
      "[]",
      {
        ...makeStorageData(),
        version: undefined,
      },
      {
        ...makeStorageData(),
        version: "1",
      },
      {
        ...makeStorageData(),
        contractId: "not-a-contract",
      },
      {
        ...makeStorageData(),
        networkPassphrase: "",
      },
      {
        ...makeStorageData(),
        agreements: "not-an-array",
      },
      {
        ...makeStorageData(),
        lastScannedLedger: -1,
      },
      {
        ...makeStorageData(),
        lastScannedLedger: 1.5,
      },
      {
        ...makeStorageData(),
        updatedAt: "yesterday",
      },
    ];

    for (const value of cases) {
      const fake = makeFakeStorage();
      seedStorage(fake.store, value);

      const result = loadAgreementDiscovery({
        storage: fake.storage,
        scope: SCOPE,
      });

      expect(result.status).toBe("corrupt");
      expect(result.data).toBeNull();
    }
  });

  it("returns outdated for unsupported storage versions", () => {
    for (const version of [0, 2, 99]) {
      const fake = makeFakeStorage();
      seedStorage(fake.store, { ...makeStorageData(), version });

      const result = loadAgreementDiscovery({
        storage: fake.storage,
        scope: SCOPE,
      });

      expect(result.status).toBe("outdated");
      expect(result.data).toBeNull();
    }
  });

  it("returns mismatched for a different contract ID or network passphrase", () => {
    const contractFake = makeFakeStorage();
    seedStorage(contractFake.store, makeStorageData());

    const contractResult = loadAgreementDiscovery({
      storage: contractFake.storage,
      scope: OTHER_SCOPE,
    });
    expect(contractResult.status).toBe("mismatched");
    expect(contractResult.data).toBeNull();

    const networkFake = makeFakeStorage();
    seedStorage(networkFake.store, makeStorageData());

    const networkResult = loadAgreementDiscovery({
      storage: networkFake.storage,
      scope: { contractId: TEST_CONTRACT_ID, networkPassphrase: OTHER_PASSPHRASE },
    });
    expect(networkResult.status).toBe("mismatched");
    expect(networkResult.data).toBeNull();
  });

  it("rejects invalid records and keeps valid records on load", () => {
    const fake = makeFakeStorage();
    const valid = makeRecord({ id: "1" });
    const invalidRecords: unknown[] = [
      { ...makeRecord(), id: 123 },
      { ...makeRecord(), id: "not-decimal" },
      { ...makeRecord(), id: "18446744073709551616" },
      { ...makeRecord(), source: "unknown" },
      { ...makeRecord(), discoveredAt: "not-a-timestamp" },
      { ...makeRecord(), ledger: -1 },
      { ...makeRecord(), ledger: 1.5 },
      { ...makeRecord(), ledger: Number.MAX_SAFE_INTEGER + 1 },
      { ...makeRecord(), eventId: "" },
      {
        ...makeRecord(),
        summary: {
          client: "not-an-address",
          freelancer: FREELANCER,
          totalAmount: "100",
        },
      },
      {
        ...makeRecord(),
        summary: {
          client: CLIENT,
          freelancer: FREELANCER,
          totalAmount: "0",
        },
      },
      {
        ...makeRecord(),
        summary: {
          client: CLIENT,
          freelancer: FREELANCER,
          totalAmount: "-5",
        },
      },
      {
        ...makeRecord(),
        summary: {
          client: CLIENT,
          freelancer: FREELANCER,
          totalAmount: "170141183460469231731687303715884105728",
        },
      },
      { ...makeRecord(), summary: "not-a-summary" },
    ];

    seedStorage(fake.store, {
      ...makeStorageData(),
      agreements: [valid, ...invalidRecords],
    });

    const result = loadAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data.agreements).toEqual([valid]);
      expect(result.rejectedRecords).toBe(invalidRecords.length);
    }
  });

  it("accepts the exact positive i128 maximum in summary amounts", () => {
    const fake = makeFakeStorage();
    const record = makeRecord({
      id: "77",
      summary: {
        client: CLIENT,
        freelancer: FREELANCER,
        totalAmount: I128_MAX,
      },
    });

    const saved = saveAgreementDiscovery(
      makeStorageData({ agreements: [record] }),
      { storage: fake.storage, scope: SCOPE },
    );
    expect(saved.ok).toBe(true);

    const loaded = loadAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") {
      expect(loaded.data.agreements[0].summary?.totalAmount).toBe(I128_MAX);
    }
  });

  it("deduplicates canonical IDs and merges event and manual sources", () => {
    const fake = makeFakeStorage();
    const manual = makeRecord({
      id: "0007",
      source: "manual",
      discoveredAt: LATER,
      ledger: undefined,
      eventId: undefined,
      summary: undefined,
    });
    const event = makeRecord({
      id: "7",
      source: "event",
      discoveredAt: EARLIER,
      ledger: 700,
      eventId: "event-7",
      summary: {
        client: CLIENT,
        freelancer: FREELANCER,
        totalAmount: "700",
      },
    });

    const result = upsertAgreementDiscoveryRecords(
      [manual, event, { ...event, eventId: "event-7-duplicate" }],
      {
        storage: fake.storage,
        scope: SCOPE,
        now: () => NOW,
      },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.agreements).toEqual([
        {
          id: "7",
          source: "event+manual",
          discoveredAt: EARLIER,
          ledger: 700,
          eventId: "event-7",
          summary: {
            client: CLIENT,
            freelancer: FREELANCER,
            totalAmount: "700",
          },
        },
      ]);
    }
  });

  it("deduplicates records loaded from storage", () => {
    const fake = makeFakeStorage();
    seedStorage(fake.store, {
      ...makeStorageData(),
      agreements: [
        makeRecord({
          id: "0009",
          source: "manual",
          discoveredAt: LATER,
          ledger: undefined,
          eventId: undefined,
          summary: undefined,
        }),
        makeRecord({
          id: "9",
          source: "event",
          discoveredAt: EARLIER,
          ledger: 900,
          eventId: "event-9",
        }),
      ],
    });

    const result = loadAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data.agreements).toHaveLength(1);
      expect(result.data.agreements[0]).toMatchObject({
        id: "9",
        source: "event+manual",
        discoveredAt: EARLIER,
        ledger: 900,
        eventId: "event-9",
      });
    }
  });

  it("enforces the 500-record limit and rejects the 501st record", () => {
    const fake = makeFakeStorage();
    const records = Array.from({ length: MAX_STORED_AGREEMENTS }, (_, index) =>
      makeRecord({ id: String(index + 1), eventId: `event-${index + 1}` }),
    );

    const first = upsertAgreementDiscoveryRecords(records, {
      storage: fake.storage,
      scope: SCOPE,
      now: () => NOW,
    });
    expect(first.ok).toBe(true);
    expect(fake.store.has(AGREEMENT_STORAGE_KEY)).toBe(true);
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);
    const callsBefore = fake.setItem.mock.calls.length;

    const extra = makeRecord({ id: "501", eventId: "event-501" });
    const second = upsertAgreementDiscoveryRecords([extra], {
      storage: fake.storage,
      scope: SCOPE,
      now: () => NOW,
    });

    expect(second).toMatchObject({ ok: false, reason: "capacity_exceeded" });
    expect(fake.setItem.mock.calls.length).toBe(callsBefore);
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);

    const loaded = loadAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") {
      expect(loaded.data.agreements).toHaveLength(MAX_STORED_AGREEMENTS);
    }

    const directSave = saveAgreementDiscovery(
      makeStorageData({ agreements: [...records, extra] }),
      { storage: fake.storage, scope: SCOPE },
    );
    expect(directSave).toMatchObject({
      ok: false,
      reason: "capacity_exceeded",
    });
  });

  it("returns unavailable when storage is missing or has no storage methods", () => {
    const missing = loadAgreementDiscovery({ storage: null, scope: SCOPE });
    expect(missing.status).toBe("unavailable");
    expect(missing.data).toBeNull();

    const invalidStorage = {} as unknown as StorageLike;
    expect(
      loadAgreementDiscovery({ storage: invalidStorage, scope: SCOPE }).status,
    ).toBe("unavailable");
    expect(
      upsertAgreementDiscoveryRecords([makeRecord()], {
        storage: null,
        scope: SCOPE,
      }),
    ).toMatchObject({ ok: false, reason: "unavailable" });
    expect(
      clearAgreementDiscovery({ storage: null, scope: SCOPE }),
    ).toMatchObject({ ok: false, reason: "unavailable" });
  });

  it("handles getItem exceptions safely", () => {
    const fake = makeFakeStorage();
    fake.getItem.mockImplementation(() => {
      throw new Error("storage blocked");
    });

    const loaded = loadAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(loaded.status).toBe("unavailable");
    expect(loaded.data).toBeNull();

    const write = upsertAgreementDiscoveryRecords([makeRecord()], {
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(write).toMatchObject({ ok: false, reason: "unavailable" });
    expect(fake.setItem).not.toHaveBeenCalled();
  });

  it("handles setItem exceptions and quota failures", () => {
    const fake = makeFakeStorage();
    fake.setItem.mockImplementation(() => {
      const error = new Error("quota exceeded");
      error.name = "QuotaExceededError";
      throw error;
    });

    const saved = saveAgreementDiscovery(makeStorageData(), {
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(saved).toMatchObject({ ok: false, reason: "write_failed" });
    expect(fake.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);

    const upserted = upsertAgreementDiscoveryRecords([makeRecord()], {
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(upserted).toMatchObject({ ok: false, reason: "write_failed" });
  });

  it("preserves existing valid data after a failed write", () => {
    const fake = makeFakeStorage();
    const initial = makeStorageData();
    const saved = saveAgreementDiscovery(initial, {
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(saved.ok).toBe(true);
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);

    fake.setItem.mockImplementation(() => {
      throw new Error("quota exceeded");
    });

    const write = upsertAgreementDiscoveryRecords(
      [makeRecord({ id: "2", eventId: "event-2", ledger: 200 })],
      { storage: fake.storage, scope: SCOPE, now: () => LATER },
    );
    expect(write).toMatchObject({ ok: false, reason: "write_failed" });
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);

    const loaded = loadAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(loaded).toEqual({
      status: "ok",
      data: initial,
      rejectedRecords: 0,
    });
  });

  it("rejects writes on scope mismatch and allows explicit clearing", () => {
    const fake = makeFakeStorage();
    const existing = makeStorageData();
    seedStorage(fake.store, existing);
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);

    const mismatchLoad = loadAgreementDiscovery({
      storage: fake.storage,
      scope: OTHER_SCOPE,
    });
    expect(mismatchLoad.status).toBe("mismatched");

    const upsert = upsertAgreementDiscoveryRecords(
      [makeRecord({ id: "2" })],
      { storage: fake.storage, scope: OTHER_SCOPE },
    );
    expect(upsert).toMatchObject({ ok: false, reason: "mismatched" });

    const replace = saveAgreementDiscovery(
      makeStorageData({
        contractId: OTHER_CONTRACT_ID,
        agreements: [makeRecord()],
      }),
      { storage: fake.storage, scope: OTHER_SCOPE },
    );
    expect(replace).toMatchObject({ ok: false, reason: "mismatched" });

    const ledger = setLastScannedLedger(900, {
      storage: fake.storage,
      scope: OTHER_SCOPE,
    });
    expect(ledger).toMatchObject({ ok: false, reason: "mismatched" });

    expect(fake.setItem).not.toHaveBeenCalled();
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);

    const dataScopeMismatch = saveAgreementDiscovery(
      makeStorageData({ contractId: OTHER_CONTRACT_ID }),
      { storage: fake.storage, scope: SCOPE },
    );
    expect(dataScopeMismatch).toMatchObject({
      ok: false,
      reason: "invalid_scope",
    });
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);

    expect(
      clearAgreementDiscovery({ storage: fake.storage, scope: SCOPE }),
    ).toMatchObject({ ok: true, removed: true, scope: SCOPE });
    expect(fake.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);

    const afterClear = loadAgreementDiscovery({
      storage: fake.storage,
      scope: OTHER_SCOPE,
    });
    expect(afterClear.status).toBe("empty");

    const writeAfterClear = upsertAgreementDiscoveryRecords(
      [makeRecord({ id: "2" })],
      { storage: fake.storage, scope: OTHER_SCOPE, now: () => NOW },
    );
    expect(writeAfterClear.ok).toBe(true);
  });

  it("clears agreement data when the expected scope matches", () => {
    const fake = makeFakeStorage();
    seedStorage(fake.store, makeStorageData());

    const missingScope = clearAgreementDiscovery({
      storage: fake.storage,
    } as unknown as Parameters<typeof clearAgreementDiscovery>[0]);
    expect(missingScope).toMatchObject({
      ok: false,
      reason: "invalid_scope",
    });
    expect(fake.removeItem).not.toHaveBeenCalled();

    const result = clearAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });

    expect(result).toEqual({ ok: true, removed: true, scope: SCOPE });
    expect(fake.removeItem).toHaveBeenCalledWith(AGREEMENT_STORAGE_KEY);
    expect(fake.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);
  });

  it("rejects clearing when the stored scope does not match", () => {
    const fake = makeFakeStorage();
    seedStorage(fake.store, makeStorageData());
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);

    const contractMismatch = clearAgreementDiscovery({
      storage: fake.storage,
      scope: OTHER_SCOPE,
    });
    expect(contractMismatch).toMatchObject({
      ok: false,
      reason: "mismatched",
      storedScope: {
        contractId: TEST_CONTRACT_ID,
        networkPassphrase: TEST_PASSPHRASE,
      },
    });

    const networkMismatch = clearAgreementDiscovery({
      storage: fake.storage,
      scope: {
        contractId: TEST_CONTRACT_ID,
        networkPassphrase: OTHER_PASSPHRASE,
      },
    });
    expect(networkMismatch).toMatchObject({
      ok: false,
      reason: "mismatched",
    });

    expect(fake.removeItem).not.toHaveBeenCalled();
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
  });

  it("does not delete corrupt stored data through normal clear", () => {
    const fake = makeFakeStorage();
    seedStorage(fake.store, "{not-json");
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);

    const result = clearAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });

    expect(result).toMatchObject({ ok: false, reason: "corrupt" });
    expect(fake.removeItem).not.toHaveBeenCalled();
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
  });

  it("does not delete outdated stored data through normal clear", () => {
    const fake = makeFakeStorage();
    seedStorage(fake.store, { ...makeStorageData(), version: 2 });
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);

    const result = clearAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });

    expect(result).toMatchObject({ ok: false, reason: "outdated" });
    expect(fake.removeItem).not.toHaveBeenCalled();
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
  });

  it("handles getItem failure during clear without deleting data", () => {
    const fake = makeFakeStorage();
    seedStorage(fake.store, makeStorageData());
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);
    fake.getItem.mockImplementation(() => {
      throw new Error("storage blocked");
    });

    const result = clearAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });

    expect(result).toMatchObject({ ok: false, reason: "unavailable" });
    expect(fake.removeItem).not.toHaveBeenCalled();
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
  });

  it("handles removeItem failures and unconfirmed deletion", () => {
    const fake = makeFakeStorage();
    seedStorage(fake.store, makeStorageData());
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);

    fake.removeItem.mockImplementation(() => {
      throw new Error("blocked");
    });
    const throwing = clearAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(throwing).toMatchObject({ ok: false, reason: "remove_failed" });
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);

    fake.removeItem.mockImplementation(() => {});
    const noOp = clearAgreementDiscovery({
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(noOp).toMatchObject({ ok: false, reason: "remove_failed" });
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);

    const storageWithoutRemove: StorageLike = {
      getItem: fake.getItem,
      setItem: fake.setItem,
    };
    const missing = clearAgreementDiscovery({
      storage: storageWithoutRemove,
      scope: SCOPE,
    });
    expect(missing).toMatchObject({ ok: false, reason: "remove_failed" });
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
  });

  it("requires the exact stored scope for explicit mismatched-scope removal", () => {
    const fake = makeFakeStorage();
    seedStorage(fake.store, makeStorageData());
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);

    const wrongContract = clearAgreementDiscoveryForStoredScope({
      storage: fake.storage,
      expectedStoredScope: OTHER_SCOPE,
    });
    expect(wrongContract).toMatchObject({
      ok: false,
      reason: "mismatched",
      storedScope: {
        contractId: TEST_CONTRACT_ID,
        networkPassphrase: TEST_PASSPHRASE,
      },
    });

    const wrongNetwork = clearAgreementDiscoveryForStoredScope({
      storage: fake.storage,
      expectedStoredScope: {
        contractId: TEST_CONTRACT_ID,
        networkPassphrase: OTHER_PASSPHRASE,
      },
    });
    expect(wrongNetwork).toMatchObject({ ok: false, reason: "mismatched" });
    expect(fake.removeItem).not.toHaveBeenCalled();
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);

    const exact = clearAgreementDiscoveryForStoredScope({
      storage: fake.storage,
      expectedStoredScope: {
        contractId: TEST_CONTRACT_ID,
        networkPassphrase: TEST_PASSPHRASE,
      },
    });
    expect(exact).toEqual({
      ok: true,
      removed: true,
      scope: {
        contractId: TEST_CONTRACT_ID,
        networkPassphrase: TEST_PASSPHRASE,
      },
    });
    expect(fake.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);
  });

  it("converts valid events into scoped discovery records", () => {
    const record = recordFromEvent(
      makeEvent({ agreementId: "00042", ledger: 12345 }),
      NOW,
      SCOPE,
    );

    expect(record).toEqual({
      id: "42",
      source: "event",
      discoveredAt: NOW,
      ledger: 12345,
      eventId: "event-1",
      summary: {
        client: CLIENT,
        freelancer: FREELANCER,
        totalAmount: "10000000",
      },
    });
  });

  it("rejects events from a different contract or with invalid metadata", () => {
    expect(() =>
      recordFromEvent(makeEvent({ contractId: OTHER_CONTRACT_ID }), NOW, SCOPE),
    ).toThrow(AgreementStorageError);
    expect(() =>
      recordFromEvent(makeEvent({ contractId: OTHER_CONTRACT_ID }), NOW, SCOPE),
    ).toThrow(/different contract/);

    expect(() =>
      recordFromEvent(makeEvent({ agreementId: "not-a-u64" }), NOW, SCOPE),
    ).toThrow(AgreementStorageError);
    expect(() =>
      recordFromEvent(makeEvent({ ledger: -1 }), NOW, SCOPE),
    ).toThrow(AgreementStorageError);
    expect(() =>
      recordFromEvent(makeEvent({ ledger: 1.5 }), NOW, SCOPE),
    ).toThrow(AgreementStorageError);
    expect(() =>
      recordFromEvent(makeEvent({ eventId: "" }), NOW, SCOPE),
    ).toThrow(AgreementStorageError);
    expect(() =>
      recordFromEvent(makeEvent({ client: "bad" }), NOW, SCOPE),
    ).toThrow(AgreementStorageError);
    expect(() =>
      recordFromEvent(makeEvent({ totalAmount: "0" }), NOW, SCOPE),
    ).toThrow(AgreementStorageError);
    expect(() =>
      recordFromEvent(makeEvent(), "not-a-timestamp", SCOPE),
    ).toThrow(AgreementStorageError);
  });

  it("rejects invalid writes and preserves existing data", () => {
    const fake = makeFakeStorage();
    saveAgreementDiscovery(makeStorageData(), {
      storage: fake.storage,
      scope: SCOPE,
    });
    const storedBefore = fake.store.get(AGREEMENT_STORAGE_KEY);
    const callsBefore = fake.setItem.mock.calls.length;

    const invalid = upsertAgreementDiscoveryRecords(
      [{ ...makeRecord({ id: "2" }), ledger: -5 }],
      { storage: fake.storage, scope: SCOPE },
    );
    expect(invalid).toMatchObject({ ok: false, reason: "invalid_record" });
    expect(fake.setItem.mock.calls.length).toBe(callsBefore);
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);

    const invalidLedger = setLastScannedLedger(-1, {
      storage: fake.storage,
      scope: SCOPE,
    });
    expect(invalidLedger).toMatchObject({
      ok: false,
      reason: "invalid_record",
    });
    expect(fake.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
  });

  it("updates lastScannedLedger while preserving agreements", () => {
    const fake = makeFakeStorage();
    const initial = makeStorageData({ lastScannedLedger: null });
    saveAgreementDiscovery(initial, { storage: fake.storage, scope: SCOPE });

    const result = setLastScannedLedger(750, {
      storage: fake.storage,
      scope: SCOPE,
      now: () => LATER,
    });

    expect(result.ok).toBe(true);
    expect(result).toMatchObject({
      ok: true,
      data: {
        version: 1,
        contractId: TEST_CONTRACT_ID,
        networkPassphrase: TEST_PASSPHRASE,
        agreements: initial.agreements,
        lastScannedLedger: 750,
        updatedAt: LATER,
      },
    });
  });

  it("reads the default scope from Stellar config", () => {
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", TEST_CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", TEST_RPC_URL);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", TEST_PASSPHRASE);
    vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", OTHER_CONTRACT_ID);

    expect(getAgreementStorageScope()).toEqual(SCOPE);
  });

  it("uses the configured scope when no explicit scope is passed", () => {
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", TEST_CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", TEST_RPC_URL);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", TEST_PASSPHRASE);
    vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", OTHER_CONTRACT_ID);
    const fake = makeFakeStorage();
    const options: AgreementStorageOptions = { storage: fake.storage };

    const result = upsertAgreementDiscoveryRecords([makeRecord()], {
      ...options,
      now: () => NOW,
    });
    expect(result.ok).toBe(true);

    const loaded = loadAgreementDiscovery({ storage: fake.storage });
    expect(loaded.status).toBe("ok");
    if (loaded.status === "ok") {
      expect(loaded.data.contractId).toBe(TEST_CONTRACT_ID);
      expect(loaded.data.networkPassphrase).toBe(TEST_PASSPHRASE);
    }
  });
});
