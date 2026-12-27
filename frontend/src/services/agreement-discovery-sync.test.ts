// @vitest-environment node

import {
  Address,
  Contract,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AgreementDiscoveryRecord,
  AgreementDiscoveryStorage,
} from "@/types/agreement";

import {
  AGREEMENT_STORAGE_KEY,
  MAX_STORED_AGREEMENTS,
  type StorageLike,
} from "./agreement-storage";
import {
  importAgreementId,
  syncAgreementDiscovery,
} from "./agreement-discovery-sync";

const TEST_CONTRACT_ID =
  "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const TEST_SAC_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TEST_RPC_URL = "https://soroban-testnet.stellar.org";
const TEST_PASSPHRASE = "Test SDF Network ; September 2015";

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const NOW = "2026-12-26T10:00:00.000Z";
const EARLIER = "2026-12-25T10:00:00.000Z";

const SCOPE = {
  contractId: TEST_CONTRACT_ID,
  networkPassphrase: TEST_PASSPHRASE,
};

const OTHER_SCOPE = {
  contractId: TEST_SAC_ID,
  networkPassphrase: TEST_PASSPHRASE,
};

const OTHER_NETWORK_PASSPHRASE = "Test SDF Future Network ; October 2022";

type FakeStorage = {
  store: Map<string, string>;
  storage: StorageLike;
  getItem: ReturnType<typeof vi.fn>;
  setItem: ReturnType<typeof vi.fn>;
  removeItem: ReturnType<typeof vi.fn>;
};

type FakeServer = {
  getHealth: ReturnType<typeof vi.fn>;
  getLatestLedger: ReturnType<typeof vi.fn>;
  getEvents: ReturnType<typeof vi.fn>;
  simulateTransaction: ReturnType<typeof vi.fn>;
  sendTransaction: ReturnType<typeof vi.fn>;
};

type EventsRequest = {
  startLedger?: number;
  endLedger?: number;
  cursor?: string;
  limit?: number;
};

function makeFakeStorage(): FakeStorage {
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
  return {
    store,
    storage: { getItem, setItem, removeItem },
    getItem,
    setItem,
    removeItem,
  };
}

function makeFakeServer(): FakeServer {
  return {
    getHealth: vi.fn(),
    getLatestLedger: vi.fn(),
    getEvents: vi.fn(),
    simulateTransaction: vi.fn(),
    sendTransaction: vi.fn(),
  };
}

function asServer(fake: FakeServer): rpc.Server {
  return fake as unknown as rpc.Server;
}

function queueLedgerRange(
  fake: FakeServer,
  options: { latest?: number; oldest?: number; retention?: number } = {},
): void {
  const latest = options.latest ?? 500;
  fake.getLatestLedger.mockResolvedValue({
    id: `ledger-${latest}`,
    sequence: latest,
    protocolVersion: 23,
    closeTime: "1798000000",
  });
  fake.getHealth.mockResolvedValue({
    status: "healthy",
    latestLedger: latest,
    oldestLedger: options.oldest ?? 100,
    ledgerRetentionWindow: options.retention ?? 400,
  });
}

function makePage(
  events: unknown[] = [],
  cursor = "cursor-1",
  latestLedger = 500,
  oldestLedger = 100,
) {
  return {
    events,
    cursor,
    latestLedger,
    oldestLedger,
    latestLedgerCloseTime: "1",
    oldestLedgerCloseTime: "1",
  };
}

function makeValueMap(entries: Array<[string, xdr.ScVal]>): xdr.ScVal {
  return xdr.ScVal.scvMap(
    entries.map(
      ([key, val]) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(key),
          val,
        }),
    ),
  );
}

function makeAgreementCreatedEvent(
  agreementId = "1",
  overrides: Record<string, unknown> = {},
) {
  return {
    id: `event-${agreementId}`,
    type: "contract",
    ledger: 450,
    ledgerClosedAt: NOW,
    transactionIndex: 0,
    operationIndex: 0,
    txHash: `tx-${agreementId}`,
    contractId: new Contract(TEST_CONTRACT_ID),
    topic: [
      nativeToScVal("agreement_created", { type: "symbol" }),
      nativeToScVal(BigInt(agreementId), { type: "u64" }),
    ],
    value: makeValueMap([
      ["client", new Address(CLIENT).toScVal()],
      ["freelancer", new Address(FREELANCER).toScVal()],
      ["total_amount", nativeToScVal(BigInt("10000000"), { type: "i128" })],
    ]),
    ...overrides,
  };
}

function queueSingleEventScan(
  fake: FakeServer,
  event: unknown,
  cursor = "cursor-1",
): void {
  fake.getEvents.mockImplementation(async (request: unknown) => {
    const req = request as EventsRequest;
    if (req.startLedger !== undefined) {
      return makePage([event], cursor);
    }
    return makePage([], `${req.cursor ?? "cursor"}-end`);
  });
}

function queueBoundedEventScan(fake: FakeServer, events: unknown[]): void {
  fake.getEvents.mockImplementation(async (request: unknown) => {
    const req = request as EventsRequest;
    if (req.startLedger !== undefined) {
      const start = req.startLedger;
      const end = req.endLedger ?? Number.POSITIVE_INFINITY;
      const inRange = events.filter((event) => {
        const ledger = (event as { ledger?: unknown }).ledger;
        return typeof ledger === "number" && ledger >= start && ledger < end;
      });
      return makePage(inRange, "cursor-1");
    }
    return makePage([], `${req.cursor ?? "cursor"}-end`);
  });
}

function makeRecord(
  overrides: Partial<AgreementDiscoveryRecord> = {},
): AgreementDiscoveryRecord {
  return {
    id: "1",
    source: "event",
    discoveredAt: EARLIER,
    ledger: 450,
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
    lastScannedLedger: 300,
    updatedAt: EARLIER,
    ...overrides,
  };
}

function makeRecords(count: number): AgreementDiscoveryRecord[] {
  return Array.from({ length: count }, (_, index) =>
    makeRecord({
      id: String(index + 1),
      eventId: `event-${index + 1}`,
      ledger: 100 + index,
    }),
  );
}

function seedStorage(fake: FakeStorage, value: unknown): void {
  fake.store.set(
    AGREEMENT_STORAGE_KEY,
    typeof value === "string" ? value : JSON.stringify(value),
  );
}

function readStored(fake: FakeStorage): AgreementDiscoveryStorage {
  return JSON.parse(
    fake.store.get(AGREEMENT_STORAGE_KEY) ?? "null",
  ) as AgreementDiscoveryStorage;
}

function queueValidationSuccess(fake: FakeServer): void {
  fake.simulateTransaction.mockResolvedValue({
    id: "sim-1",
    latestLedger: 500,
    events: [],
    result: {
      auth: [],
      retval: nativeToScVal(BigInt("0"), { type: "u64" }),
    },
  });
}

function queueValidationError(fake: FakeServer, code: number): void {
  fake.simulateTransaction.mockResolvedValue({
    id: "sim-error",
    latestLedger: 500,
    events: [],
    error: `HostError: Error(Contract, #${code})`,
  });
}

describe("agreement discovery sync service", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", TEST_CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", TEST_RPC_URL);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", TEST_PASSPHRASE);
    vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", TEST_SAC_ID);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe("discovery synchronization", () => {
    it("scans from the oldest retained ledger on first sync and persists records and cursor", async () => {
      const fakeStorage = makeFakeStorage();
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer, { latest: 500, oldest: 100 });
      const event = makeAgreementCreatedEvent("1", { ledger: 450 });
      queueSingleEventScan(fakeServer, event);

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result.status).toBe("synced");
      if (result.status !== "synced") {
        throw new Error("Expected sync to succeed.");
      }

      expect(result.fromLedger).toBe(100);
      expect(result.toLedger).toBe(501);
      expect(result.lastScannedLedger).toBe(501);
      expect(result.discoveredRecords).toEqual([
        {
          id: "1",
          source: "event",
          discoveredAt: NOW,
          ledger: 450,
          eventId: "event-1",
          summary: {
            client: CLIENT,
            freelancer: FREELANCER,
            totalAmount: "10000000",
          },
        },
      ]);
      expect(result.storedRecords).toEqual(result.discoveredRecords);
      expect(result.rejectedEvents).toEqual([]);

      const rangeRequests = fakeServer.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .filter((request) => request.startLedger !== undefined);
      expect(
        rangeRequests.map((request) => [
          request.startLedger,
          request.endLedger,
        ]),
      ).toEqual([[100, 501]]);
      expect(fakeServer.getLatestLedger).toHaveBeenCalledTimes(1);
      expect(fakeServer.getHealth).toHaveBeenCalledTimes(1);
      expect(fakeServer.sendTransaction).not.toHaveBeenCalled();

      const stored = readStored(fakeStorage);
      expect(stored.lastScannedLedger).toBe(501);
      expect(stored.agreements).toEqual(result.discoveredRecords);
      expect(stored.updatedAt).toBe(NOW);
    });

    it("resumes from the saved cursor using inclusive start and exclusive latest+1 end", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer, { latest: 500, oldest: 100 });
      queueSingleEventScan(
        fakeServer,
        makeAgreementCreatedEvent("2", { ledger: 480 }),
      );

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result.status).toBe("synced");
      if (result.status !== "synced") {
        throw new Error("Expected sync to succeed.");
      }
      expect(result.fromLedger).toBe(300);
      expect(result.toLedger).toBe(501);
      expect(result.storedRecords.map((record) => record.id)).toEqual([
        "1",
        "2",
      ]);

      const rangeRequest = fakeServer.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .find((request) => request.startLedger !== undefined);
      expect(rangeRequest?.startLedger).toBe(300);
      expect(rangeRequest?.endLedger).toBe(501);

      const stored = readStored(fakeStorage);
      expect(stored.lastScannedLedger).toBe(501);
      expect(stored.agreements.map((record) => record.id)).toEqual(["1", "2"]);
    });

    it("includes an event on the final available ledger with inclusive start and exclusive end bounds", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer, { latest: 500, oldest: 100 });
      queueBoundedEventScan(fakeServer, [
        makeAgreementCreatedEvent("2", { ledger: 500 }),
        makeAgreementCreatedEvent("3", { ledger: 501 }),
      ]);

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result.status).toBe("synced");
      if (result.status !== "synced") {
        throw new Error("Expected sync to succeed.");
      }
      expect(result.fromLedger).toBe(300);
      expect(result.toLedger).toBe(501);
      expect(result.discoveredRecords.map((record) => record.id)).toEqual(["2"]);
      expect(result.discoveredRecords[0].ledger).toBe(500);
      expect(result.storedRecords.map((record) => record.id)).toEqual([
        "1",
        "2",
      ]);

      const rangeRequest = fakeServer.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .find((request) => request.startLedger !== undefined);
      expect(rangeRequest?.startLedger).toBe(300);
      expect(rangeRequest?.endLedger).toBe(501);
      expect(readStored(fakeStorage).lastScannedLedger).toBe(501);
    });

    it("clamps an old saved cursor to the oldest ledger still in RPC retention", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 50 }));
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer, { latest: 500, oldest: 250 });
      fakeServer.getEvents.mockResolvedValue(makePage([]));

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result.status).toBe("synced");
      if (result.status !== "synced") {
        throw new Error("Expected sync to succeed.");
      }
      expect(result.fromLedger).toBe(250);
      expect(result.toLedger).toBe(501);

      const rangeRequests = fakeServer.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .filter((request) => request.startLedger !== undefined);
      expect(
        rangeRequests.map((request) => [
          request.startLedger,
          request.endLedger,
        ]),
      ).toEqual([[250, 501]]);
      expect(readStored(fakeStorage).lastScannedLedger).toBe(501);
    });

    it("stays up to date without scanning or writing when the cursor is current or ahead", async () => {
      for (const cursor of [501, 600]) {
        const fakeStorage = makeFakeStorage();
        const initial = makeStorageData({ lastScannedLedger: cursor });
        seedStorage(fakeStorage, initial);
        const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
        const fakeServer = makeFakeServer();
        queueLedgerRange(fakeServer, { latest: 500, oldest: 100 });

        const result = await syncAgreementDiscovery({
          storage: fakeStorage.storage,
          scope: SCOPE,
          server: asServer(fakeServer),
          now: () => NOW,
        });

        expect(result.status).toBe("up_to_date");
        if (result.status !== "up_to_date") {
          throw new Error("Expected up_to_date.");
        }
        expect(result.fromLedger).toBe(Math.max(cursor, 100));
        expect(result.toLedger).toBe(501);
        expect(result.lastScannedLedger).toBe(cursor);
        expect(result.discoveredRecords).toEqual([]);
        expect(result.storedRecords).toEqual(initial.agreements);
        expect(fakeServer.getEvents).not.toHaveBeenCalled();
        expect(fakeStorage.setItem).not.toHaveBeenCalled();
        expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
      }
    });

    it("returns rpc_error and leaves the cursor unchanged when scanning fails", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      fakeServer.getEvents.mockRejectedValue(new Error("rpc unavailable"));

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result.status).toBe("rpc_error");
      expect(fakeStorage.setItem).not.toHaveBeenCalled();
      expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
      expect(readStored(fakeStorage).lastScannedLedger).toBe(300);
      expect(fakeServer.sendTransaction).not.toHaveBeenCalled();
    });

    it("returns rpc_error without scanning when ledger information fails", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      fakeServer.getHealth.mockRejectedValue(new Error("health unavailable"));

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
      });

      expect(result.status).toBe("rpc_error");
      expect(fakeServer.getEvents).not.toHaveBeenCalled();
      expect(fakeStorage.setItem).not.toHaveBeenCalled();
      expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
    });

    it("returns rpc_error and leaves the cursor unchanged when a later event page fails", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      fakeServer.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger !== undefined) {
          return makePage(
            [makeAgreementCreatedEvent("2", { ledger: 470 })],
            "cursor-1",
          );
        }
        throw new Error("page failed");
      });

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
      });

      expect(result.status).toBe("rpc_error");
      expect(fakeStorage.setItem).not.toHaveBeenCalled();
      expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
    });

    it("returns rpc_error and leaves the cursor unchanged when the event cursor repeats", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      let page = 0;
      fakeServer.getEvents.mockImplementation(async () => {
        page += 1;
        return makePage(
          [makeAgreementCreatedEvent(String(page), { ledger: 450 })],
          "same-cursor",
        );
      });

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
      });

      expect(result.status).toBe("rpc_error");
      expect(fakeStorage.setItem).not.toHaveBeenCalled();
      expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
    });

    it("preserves valid events but does not advance the cursor when the scan has rejected events", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      const validEvent = makeAgreementCreatedEvent("2", { ledger: 470 });
      fakeServer.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger !== undefined) {
          return makePage(
            [
              validEvent,
              makeAgreementCreatedEvent("3", {
                id: "bad-event",
                ledger: 475,
                type: "system",
              }),
            ],
            "cursor-1",
          );
        }
        return makePage([], "cursor-1-end");
      });

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result.status).toBe("partial_scan");
      if (result.status !== "partial_scan") {
        throw new Error("Expected a partial scan result.");
      }
      expect(result.fromLedger).toBe(300);
      expect(result.toLedger).toBe(501);
      expect(result.lastScannedLedger).toBe(300);
      expect(result.discoveredRecords.map((record) => record.id)).toEqual(["2"]);
      expect(result.rejectedEvents).toHaveLength(1);
      expect(result.rejectedEvents[0].eventId).toBe("bad-event");
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.storedRecords.map((record) => record.id)).toEqual([
        "1",
        "2",
      ]);
      const afterPartial = readStored(fakeStorage);
      expect(afterPartial.lastScannedLedger).toBe(300);
      expect(afterPartial.agreements.map((record) => record.id)).toEqual([
        "1",
        "2",
      ]);

      fakeServer.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger !== undefined) {
          return makePage([validEvent], "cursor-1");
        }
        return makePage([], "cursor-1-end");
      });
      const retried = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(retried.status).toBe("synced");
      if (retried.status !== "synced") {
        throw new Error("Expected retry to succeed.");
      }
      expect(retried.fromLedger).toBe(300);
      expect(retried.toLedger).toBe(501);
      const rangeRequests = fakeServer.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .filter((request) => request.startLedger !== undefined);
      expect(
        rangeRequests.map((request) => [
          request.startLedger,
          request.endLedger,
        ]),
      ).toEqual([
        [300, 501],
        [300, 501],
      ]);
      const afterRetry = readStored(fakeStorage);
      expect(afterRetry.lastScannedLedger).toBe(501);
      expect(afterRetry.agreements.map((record) => record.id)).toEqual([
        "1",
        "2",
      ]);
    });

    it("merges discovered events with an existing manual record", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(
        fakeStorage,
        makeStorageData({
          agreements: [
            makeRecord({
              id: "7",
              source: "manual",
              discoveredAt: EARLIER,
              ledger: undefined,
              eventId: undefined,
              summary: undefined,
            }),
          ],
          lastScannedLedger: 300,
        }),
      );
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      queueSingleEventScan(
        fakeServer,
        makeAgreementCreatedEvent("7", { ledger: 480 }),
      );

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result.status).toBe("synced");
      if (result.status !== "synced") {
        throw new Error("Expected sync to succeed.");
      }
      expect(result.storedRecords).toEqual([
        {
          id: "7",
          source: "event+manual",
          discoveredAt: EARLIER,
          ledger: 480,
          eventId: "event-7",
          summary: {
            client: CLIENT,
            freelancer: FREELANCER,
            totalAmount: "10000000",
          },
        },
      ]);
      expect(readStored(fakeStorage).agreements).toHaveLength(1);
    });

    it("returns storage_error and keeps the old cursor when record persistence fails", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      queueSingleEventScan(
        fakeServer,
        makeAgreementCreatedEvent("2", { ledger: 470 }),
      );
      fakeStorage.setItem.mockImplementation(() => {
        throw new Error("quota exceeded");
      });

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result).toMatchObject({
        status: "storage_error",
        reason: "write_failed",
      });
      expect(fakeStorage.setItem).toHaveBeenCalledTimes(1);
      expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
      expect(readStored(fakeStorage).lastScannedLedger).toBe(300);
    });

    it("keeps the old cursor when cursor persistence fails after records are saved, and retry is idempotent", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(fakeStorage, makeStorageData({ lastScannedLedger: 300 }));
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      queueSingleEventScan(
        fakeServer,
        makeAgreementCreatedEvent("2", { ledger: 470 }),
      );

      let writeCalls = 0;
      fakeStorage.setItem.mockImplementation((key: string, value: string) => {
        writeCalls += 1;
        if (writeCalls === 2) {
          throw new Error("quota exceeded on cursor write");
        }
        fakeStorage.store.set(key, value);
      });

      const failed = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(failed).toMatchObject({
        status: "storage_error",
        reason: "write_failed",
      });
      expect(fakeStorage.setItem).toHaveBeenCalledTimes(2);
      const afterFailure = readStored(fakeStorage);
      expect(afterFailure.lastScannedLedger).toBe(300);
      expect(afterFailure.agreements.map((record) => record.id)).toEqual([
        "1",
        "2",
      ]);

      fakeStorage.setItem.mockImplementation((key: string, value: string) => {
        fakeStorage.store.set(key, value);
      });
      const retried = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(retried.status).toBe("synced");
      if (retried.status !== "synced") {
        throw new Error("Expected retry to succeed.");
      }
      expect(retried.discoveredRecords.map((record) => record.id)).toEqual([
        "2",
      ]);
      const afterRetry = readStored(fakeStorage);
      expect(afterRetry.lastScannedLedger).toBe(501);
      expect(afterRetry.agreements.map((record) => record.id)).toEqual([
        "1",
        "2",
      ]);
    });

    it("surfaces capacity_exceeded without deleting existing records or advancing the cursor", async () => {
      const fakeStorage = makeFakeStorage();
      const fullStorage = makeStorageData({
        agreements: makeRecords(MAX_STORED_AGREEMENTS),
        lastScannedLedger: 300,
      });
      seedStorage(fakeStorage, fullStorage);
      const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
      const fakeServer = makeFakeServer();
      queueLedgerRange(fakeServer);
      queueSingleEventScan(
        fakeServer,
        makeAgreementCreatedEvent("501", { ledger: 470 }),
      );

      const result = await syncAgreementDiscovery({
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result).toMatchObject({ status: "capacity_exceeded" });
      expect(fakeStorage.setItem).not.toHaveBeenCalled();
      expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
      expect(readStored(fakeStorage).agreements).toHaveLength(
        MAX_STORED_AGREEMENTS,
      );
      expect(readStored(fakeStorage).lastScannedLedger).toBe(300);
    });

    it("rejects explicit contract or network scope mismatches before reading storage or scanning", async () => {
      for (const scope of [
        { contractId: TEST_SAC_ID, networkPassphrase: TEST_PASSPHRASE },
        {
          contractId: TEST_CONTRACT_ID,
          networkPassphrase: OTHER_NETWORK_PASSPHRASE,
        },
      ]) {
        const fakeStorage = makeFakeStorage();
        seedStorage(fakeStorage, makeStorageData());
        const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
        const fakeServer = makeFakeServer();
        queueLedgerRange(fakeServer);

        const result = await syncAgreementDiscovery({
          storage: fakeStorage.storage,
          scope,
          server: asServer(fakeServer),
          now: () => NOW,
        });

        expect(result).toMatchObject({
          status: "storage_error",
          reason: "mismatched",
        });
        expect(fakeStorage.getItem).not.toHaveBeenCalled();
        expect(fakeStorage.setItem).not.toHaveBeenCalled();
        expect(fakeServer.getLatestLedger).not.toHaveBeenCalled();
        expect(fakeServer.getHealth).not.toHaveBeenCalled();
        expect(fakeServer.getEvents).not.toHaveBeenCalled();
        expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
      }
    });

    it("refuses to overwrite corrupt or mismatched storage", async () => {
      const corrupt = makeFakeStorage();
      seedStorage(corrupt, "{not-json");
      const corruptBefore = corrupt.store.get(AGREEMENT_STORAGE_KEY);
      const corruptServer = makeFakeServer();

      const corruptResult = await syncAgreementDiscovery({
        storage: corrupt.storage,
        scope: SCOPE,
        server: asServer(corruptServer),
      });

      expect(corruptResult).toMatchObject({
        status: "storage_error",
        reason: "corrupt",
      });
      expect(corruptServer.getLatestLedger).not.toHaveBeenCalled();
      expect(corrupt.setItem).not.toHaveBeenCalled();
      expect(corrupt.store.get(AGREEMENT_STORAGE_KEY)).toBe(corruptBefore);

      const mismatched = makeFakeStorage();
      seedStorage(mismatched, makeStorageData());
      const mismatchedBefore = mismatched.store.get(AGREEMENT_STORAGE_KEY);
      const mismatchedServer = makeFakeServer();

      const mismatchedResult = await syncAgreementDiscovery({
        storage: mismatched.storage,
        scope: OTHER_SCOPE,
        server: asServer(mismatchedServer),
      });

      expect(mismatchedResult).toMatchObject({
        status: "storage_error",
        reason: "mismatched",
      });
      expect(mismatchedServer.getLatestLedger).not.toHaveBeenCalled();
      expect(mismatched.setItem).not.toHaveBeenCalled();
      expect(mismatched.store.get(AGREEMENT_STORAGE_KEY)).toBe(
        mismatchedBefore,
      );
    });
  });

  describe("manual import", () => {
    it("imports a valid existing agreement and stores one canonical manual record", async () => {
      const fakeStorage = makeFakeStorage();
      const fakeServer = makeFakeServer();
      queueValidationSuccess(fakeServer);

      const result = await importAgreementId(" 00042 ", {
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result).toEqual({
        status: "imported",
        id: "42",
        record: {
          id: "42",
          source: "manual",
          discoveredAt: NOW,
        },
        records: [
          {
            id: "42",
            source: "manual",
            discoveredAt: NOW,
          },
        ],
        merged: false,
      });
      expect(fakeServer.simulateTransaction).toHaveBeenCalledTimes(1);
      expect(fakeServer.sendTransaction).not.toHaveBeenCalled();

      const stored = readStored(fakeStorage);
      expect(stored.agreements).toEqual([
        { id: "42", source: "manual", discoveredAt: NOW },
      ]);
      expect(stored.lastScannedLedger).toBeNull();
      expect(stored.updatedAt).toBe(NOW);
    });

    it("rejects invalid IDs before RPC validation or storage writes", async () => {
      for (const rawId of [
        "",
        "   ",
        "-1",
        "0x10",
        "abc",
        "18446744073709551616",
      ]) {
        const fakeStorage = makeFakeStorage();
        const fakeServer = makeFakeServer();

        const result = await importAgreementId(rawId, {
          storage: fakeStorage.storage,
          scope: SCOPE,
          server: asServer(fakeServer),
          now: () => NOW,
        });

        expect(result).toMatchObject({ status: "invalid_id" });
        expect(fakeServer.simulateTransaction).not.toHaveBeenCalled();
        expect(fakeStorage.setItem).not.toHaveBeenCalled();
        expect(fakeStorage.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);
      }
    });

    it("returns not_found and stores nothing when the contract reports NotFound", async () => {
      const fakeStorage = makeFakeStorage();
      const fakeServer = makeFakeServer();
      queueValidationError(fakeServer, 21);

      const result = await importAgreementId(" 0007 ", {
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result).toMatchObject({ status: "not_found", id: "7" });
      expect(fakeServer.simulateTransaction).toHaveBeenCalledTimes(1);
      expect(fakeServer.sendTransaction).not.toHaveBeenCalled();
      expect(fakeStorage.setItem).not.toHaveBeenCalled();
      expect(fakeStorage.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);
    });

    it("returns rpc_error for RPC failures and other contract errors without writing", async () => {
      const rpcStorage = makeFakeStorage();
      const rpcServer = makeFakeServer();
      rpcServer.simulateTransaction.mockRejectedValue(new Error("timeout"));

      const rpcResult = await importAgreementId("7", {
        storage: rpcStorage.storage,
        scope: SCOPE,
        server: asServer(rpcServer),
        now: () => NOW,
      });

      expect(rpcResult).toMatchObject({ status: "rpc_error" });
      expect(rpcStorage.setItem).not.toHaveBeenCalled();
      expect(rpcStorage.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);

      const contractStorage = makeFakeStorage();
      const contractServer = makeFakeServer();
      queueValidationError(contractServer, 1);

      const contractResult = await importAgreementId("7", {
        storage: contractStorage.storage,
        scope: SCOPE,
        server: asServer(contractServer),
        now: () => NOW,
      });

      expect(contractResult).toMatchObject({ status: "rpc_error" });
      expect(contractStorage.setItem).not.toHaveBeenCalled();
      expect(contractStorage.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);
    });

    it("rejects explicit contract or network scope mismatches before reading storage or validating", async () => {
      for (const scope of [
        { contractId: TEST_SAC_ID, networkPassphrase: TEST_PASSPHRASE },
        {
          contractId: TEST_CONTRACT_ID,
          networkPassphrase: OTHER_NETWORK_PASSPHRASE,
        },
      ]) {
        const fakeStorage = makeFakeStorage();
        const fakeServer = makeFakeServer();
        queueValidationSuccess(fakeServer);

        const result = await importAgreementId("7", {
          storage: fakeStorage.storage,
          scope,
          server: asServer(fakeServer),
          now: () => NOW,
        });

        expect(result).toMatchObject({
          status: "storage_error",
          reason: "mismatched",
        });
        expect(fakeStorage.getItem).not.toHaveBeenCalled();
        expect(fakeStorage.setItem).not.toHaveBeenCalled();
        expect(fakeStorage.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);
        expect(fakeServer.simulateTransaction).not.toHaveBeenCalled();
        expect(fakeServer.sendTransaction).not.toHaveBeenCalled();
      }
    });

    it("returns storage_error without validating when storage is unavailable or corrupt", async () => {
      const server = makeFakeServer();

      const unavailable = await importAgreementId("7", {
        storage: null,
        scope: SCOPE,
        server: asServer(server),
        now: () => NOW,
      });
      expect(unavailable).toMatchObject({
        status: "storage_error",
        reason: "unavailable",
      });
      expect(server.simulateTransaction).not.toHaveBeenCalled();

      const corruptStorage = makeFakeStorage();
      seedStorage(corruptStorage, "{not-json");
      const corruptBefore = corruptStorage.store.get(AGREEMENT_STORAGE_KEY);
      const corruptServer = makeFakeServer();

      const corrupt = await importAgreementId("7", {
        storage: corruptStorage.storage,
        scope: SCOPE,
        server: asServer(corruptServer),
        now: () => NOW,
      });

      expect(corrupt).toMatchObject({
        status: "storage_error",
        reason: "corrupt",
      });
      expect(corruptServer.simulateTransaction).not.toHaveBeenCalled();
      expect(corruptStorage.setItem).not.toHaveBeenCalled();
      expect(corruptStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(
        corruptBefore,
      );
    });

    it("returns storage_error and stores nothing when the storage write fails", async () => {
      const fakeStorage = makeFakeStorage();
      const fakeServer = makeFakeServer();
      queueValidationSuccess(fakeServer);
      fakeStorage.setItem.mockImplementation(() => {
        throw new Error("quota exceeded");
      });

      const result = await importAgreementId("7", {
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result).toMatchObject({
        status: "storage_error",
        reason: "write_failed",
      });
      expect(fakeStorage.setItem).toHaveBeenCalledTimes(1);
      expect(fakeStorage.store.has(AGREEMENT_STORAGE_KEY)).toBe(false);
    });

    it("merges an imported ID into an existing event record instead of duplicating it", async () => {
      const fakeStorage = makeFakeStorage();
      seedStorage(
        fakeStorage,
        makeStorageData({
          agreements: [
            makeRecord({
              id: "7",
              eventId: "event-7",
              ledger: 450,
            }),
          ],
          lastScannedLedger: 300,
        }),
      );
      const fakeServer = makeFakeServer();
      queueValidationSuccess(fakeServer);

      const result = await importAgreementId("0007", {
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result.status).toBe("imported");
      if (result.status !== "imported") {
        throw new Error("Expected import to succeed.");
      }
      expect(result.id).toBe("7");
      expect(result.merged).toBe(true);
      expect(result.records).toHaveLength(1);
      expect(result.record).toEqual({
        id: "7",
        source: "event+manual",
        discoveredAt: EARLIER,
        ledger: 450,
        eventId: "event-7",
        summary: {
          client: CLIENT,
          freelancer: FREELANCER,
          totalAmount: "10000000",
        },
      });
      expect(result.records).toEqual([result.record]);
      expect(readStored(fakeStorage).agreements).toHaveLength(1);
      expect(readStored(fakeStorage).lastScannedLedger).toBe(300);
    });

    it("treats a duplicate manual import as one record and preserves the earlier discovery time", async () => {
      const fakeStorage = makeFakeStorage();
      const fakeServer = makeFakeServer();
      queueValidationSuccess(fakeServer);

      const first = await importAgreementId("7", {
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => EARLIER,
      });
      expect(first).toMatchObject({
        status: "imported",
        merged: false,
        record: { id: "7", source: "manual", discoveredAt: EARLIER },
      });

      const second = await importAgreementId("0007", {
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(second.status).toBe("imported");
      if (second.status !== "imported") {
        throw new Error("Expected duplicate import to succeed.");
      }
      expect(second.id).toBe("7");
      expect(second.merged).toBe(true);
      expect(second.records).toHaveLength(1);
      expect(second.record).toEqual({
        id: "7",
        source: "manual",
        discoveredAt: EARLIER,
      });
      expect(fakeStorage.setItem).toHaveBeenCalledTimes(2);
      expect(readStored(fakeStorage).agreements).toHaveLength(1);
    });

    it("surfaces capacity_exceeded without deleting existing records on manual import", async () => {
      const fakeStorage = makeFakeStorage();
      const fullStorage = makeStorageData({
        agreements: makeRecords(MAX_STORED_AGREEMENTS),
        lastScannedLedger: 300,
      });
      seedStorage(fakeStorage, fullStorage);
      const storedBefore = fakeStorage.store.get(AGREEMENT_STORAGE_KEY);
      const fakeServer = makeFakeServer();
      queueValidationSuccess(fakeServer);

      const result = await importAgreementId("501", {
        storage: fakeStorage.storage,
        scope: SCOPE,
        server: asServer(fakeServer),
        now: () => NOW,
      });

      expect(result).toMatchObject({ status: "capacity_exceeded" });
      expect(fakeStorage.setItem).not.toHaveBeenCalled();
      expect(fakeStorage.store.get(AGREEMENT_STORAGE_KEY)).toBe(storedBefore);
      expect(readStored(fakeStorage).agreements).toHaveLength(
        MAX_STORED_AGREEMENTS,
      );
    });
  });
});
