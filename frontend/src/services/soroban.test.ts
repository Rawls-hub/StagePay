// @vitest-environment node

import {
  nativeToScVal,
  rpc,
  type Transaction,
  type xdr,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AGREEMENT_CREATED_TOPIC,
  DEFAULT_EVENT_PAGE_LIMIT,
  MAX_EVENT_PAGE_LIMIT,
  SorobanConfigError,
  SorobanDecodingError,
  SorobanRpcError,
  SorobanSimulationError,
  createSorobanServer,
  getContractEvents,
  getLatestLedgerInfo,
  getNetworkHealth,
  getSorobanServer,
  simulateContractCall,
  type ContractEventsRequest,
} from "./soroban";

const TEST_CONTRACT_ID =
  "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const TEST_SAC_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TEST_RPC_URL = "https://soroban-testnet.stellar.org";
const TEST_PASSPHRASE = "Test SDF Network ; September 2015";
const TOPIC_XDR =
  "AAAADwAAABFhZ3JlZW1lbnRfY3JlYXRlZAAAAA==";

const testConfig = {
  contractId: TEST_CONTRACT_ID,
  rpcUrl: TEST_RPC_URL,
  networkPassphrase: TEST_PASSPHRASE,
  xlmSacId: TEST_SAC_ID,
};

type FakeServer = {
  getHealth: ReturnType<typeof vi.fn>;
  getLatestLedger: ReturnType<typeof vi.fn>;
  getEvents: ReturnType<typeof vi.fn>;
  simulateTransaction: ReturnType<typeof vi.fn>;
  sendTransaction: ReturnType<typeof vi.fn>;
};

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

function makeEvent(id: string, ledger: number) {
  return {
    id,
    type: "contract",
    ledger,
    ledgerClosedAt: "2026-12-23T00:00:00Z",
    transactionIndex: 0,
    operationIndex: 0,
    txHash: "abc",
    topic: [nativeToScVal(AGREEMENT_CREATED_TOPIC, { type: "symbol" })],
    value: nativeToScVal(0, { type: "u64" }),
  };
}

function makeEventPage() {
  return {
    events: [makeEvent("event-1", 123)],
    cursor: "cursor-1",
    latestLedger: 200,
    oldestLedger: 100,
    latestLedgerCloseTime: "1798058233",
    oldestLedgerCloseTime: "1797453434",
  };
}

describe("soroban service", () => {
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

  describe("server configuration", () => {
    it("creates a Soroban RPC server from validated config", () => {
      const server = createSorobanServer(testConfig);

      expect(server).toBeInstanceOf(rpc.Server);
      expect(server.serverURL.origin).toBe("https://soroban-testnet.stellar.org");
    });

    it("allows an HTTP endpoint when configured for localhost", () => {
      const server = createSorobanServer({
        ...testConfig,
        rpcUrl: "http://127.0.0.1:8000",
      });

      expect(server.serverURL.origin).toBe("http://127.0.0.1:8000");
    });

    it("reuses the server instance from getSorobanServer", () => {
      expect(getSorobanServer()).toBe(getSorobanServer());
    });

    it("throws a typed config error for invalid environment config", () => {
      vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", "not-a-contract");

      expect(() => createSorobanServer()).toThrow(SorobanConfigError);
    });
  });

  describe("getNetworkHealth", () => {
    it("returns validated healthy network information", async () => {
      const fake = makeFakeServer();
      fake.getHealth.mockResolvedValue({
        status: "healthy",
        latestLedger: 500,
        oldestLedger: 100,
        ledgerRetentionWindow: 400,
      });

      await expect(getNetworkHealth(asServer(fake))).resolves.toEqual({
        status: "healthy",
        latestLedger: 500,
        oldestLedger: 100,
        ledgerRetentionWindow: 400,
      });
    });

    it("throws an RPC error when the RPC request fails", async () => {
      const fake = makeFakeServer();
      fake.getHealth.mockRejectedValue(new Error("connection refused"));

      await expect(getNetworkHealth(asServer(fake))).rejects.toBeInstanceOf(
        SorobanRpcError,
      );
    });

    it("throws an RPC error for an unhealthy status", async () => {
      const fake = makeFakeServer();
      fake.getHealth.mockResolvedValue({
        status: "unhealthy",
        latestLedger: 500,
        oldestLedger: 100,
        ledgerRetentionWindow: 400,
      });

      await expect(getNetworkHealth(asServer(fake))).rejects.toBeInstanceOf(
        SorobanRpcError,
      );
    });

    it("throws a decoding error for a malformed response", async () => {
      const fake = makeFakeServer();
      fake.getHealth.mockResolvedValue({ status: "healthy" });

      await expect(getNetworkHealth(asServer(fake))).rejects.toBeInstanceOf(
        SorobanDecodingError,
      );
    });
  });

  describe("getLatestLedgerInfo", () => {
    it("returns the latest ledger fields", async () => {
      const fake = makeFakeServer();
      fake.getLatestLedger.mockResolvedValue({
        id: "ledger-id",
        sequence: 1234,
        protocolVersion: 30,
        closeTime: "1798058233",
        headerXdr: {},
        metadataXdr: {},
      });

      await expect(getLatestLedgerInfo(asServer(fake))).resolves.toEqual({
        id: "ledger-id",
        sequence: 1234,
        protocolVersion: 30,
        closeTime: "1798058233",
      });
    });

    it("throws an RPC error when the request fails", async () => {
      const fake = makeFakeServer();
      fake.getLatestLedger.mockRejectedValue(new Error("timeout"));

      await expect(getLatestLedgerInfo(asServer(fake))).rejects.toBeInstanceOf(
        SorobanRpcError,
      );
    });

    it("throws a decoding error for unexpected fields", async () => {
      const fake = makeFakeServer();
      fake.getLatestLedger.mockResolvedValue({
        id: "ledger-id",
        sequence: "1234",
        protocolVersion: 30,
        closeTime: "1798058233",
      });

      await expect(getLatestLedgerInfo(asServer(fake))).rejects.toBeInstanceOf(
        SorobanDecodingError,
      );
    });

    it("throws a decoding error when protocolVersion is a string", async () => {
      const fake = makeFakeServer();
      fake.getLatestLedger.mockResolvedValue({
        id: "ledger-id",
        sequence: 1234,
        protocolVersion: "30",
        closeTime: "1798058233",
      });

      await expect(getLatestLedgerInfo(asServer(fake))).rejects.toBeInstanceOf(
        SorobanDecodingError,
      );
    });

    it("throws a decoding error when protocolVersion is zero", async () => {
      const fake = makeFakeServer();
      fake.getLatestLedger.mockResolvedValue({
        id: "ledger-id",
        sequence: 1234,
        protocolVersion: 0,
        closeTime: "1798058233",
      });

      await expect(getLatestLedgerInfo(asServer(fake))).rejects.toBeInstanceOf(
        SorobanDecodingError,
      );
    });

    it("throws a decoding error when protocolVersion is negative", async () => {
      const fake = makeFakeServer();
      fake.getLatestLedger.mockResolvedValue({
        id: "ledger-id",
        sequence: 1234,
        protocolVersion: -1,
        closeTime: "1798058233",
      });

      await expect(getLatestLedgerInfo(asServer(fake))).rejects.toBeInstanceOf(
        SorobanDecodingError,
      );
    });

    it("throws a decoding error when protocolVersion is fractional", async () => {
      const fake = makeFakeServer();
      fake.getLatestLedger.mockResolvedValue({
        id: "ledger-id",
        sequence: 1234,
        protocolVersion: 30.5,
        closeTime: "1798058233",
      });

      await expect(getLatestLedgerInfo(asServer(fake))).rejects.toBeInstanceOf(
        SorobanDecodingError,
      );
    });

    it("throws a decoding error when protocolVersion is missing", async () => {
      const fake = makeFakeServer();
      fake.getLatestLedger.mockResolvedValue({
        id: "ledger-id",
        sequence: 1234,
        closeTime: "1798058233",
      });

      await expect(getLatestLedgerInfo(asServer(fake))).rejects.toBeInstanceOf(
        SorobanDecodingError,
      );
    });
  });

  describe("getContractEvents", () => {
    it("filters the configured contract by agreement_created with ledger bounds", async () => {
      const fake = makeFakeServer();
      const page = makeEventPage();
      fake.getEvents.mockResolvedValue(page);

      const result = await getContractEvents(
        { startLedger: 1000, endLedger: 2000, limit: 50 },
        asServer(fake),
      );

      expect(result).toBe(page);
      expect(fake.getEvents).toHaveBeenCalledWith({
        filters: [
          {
            type: "contract",
            contractIds: [TEST_CONTRACT_ID],
            topics: [[TOPIC_XDR]],
          },
        ],
        startLedger: 1000,
        endLedger: 2000,
        limit: 50,
      });
    });

    it("uses the default page limit when none is supplied", async () => {
      const fake = makeFakeServer();
      fake.getEvents.mockResolvedValue(makeEventPage());

      await getContractEvents({ startLedger: 1000 }, asServer(fake));

      expect(fake.getEvents).toHaveBeenCalledWith({
        filters: [
          {
            type: "contract",
            contractIds: [TEST_CONTRACT_ID],
            topics: [[TOPIC_XDR]],
          },
        ],
        startLedger: 1000,
        limit: DEFAULT_EVENT_PAGE_LIMIT,
      });
    });

    it("passes cursor pagination without ledger bounds", async () => {
      const fake = makeFakeServer();
      fake.getEvents.mockResolvedValue(makeEventPage());

      await getContractEvents(
        { cursor: "cursor-1", limit: 25 },
        asServer(fake),
      );

      const request = fake.getEvents.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(request).toEqual({
        filters: [
          {
            type: "contract",
            contractIds: [TEST_CONTRACT_ID],
            topics: [[TOPIC_XDR]],
          },
        ],
        cursor: "cursor-1",
        limit: 25,
      });
      expect(request).not.toHaveProperty("startLedger");
      expect(request).not.toHaveProperty("endLedger");
    });

    it("paginates through two pages with the exact returned cursor", async () => {
      const fake = makeFakeServer();
      const firstPage = {
        ...makeEventPage(),
        events: [makeEvent("event-1", 120)],
        cursor: "cursor-page-1",
      };
      const secondPage = {
        ...makeEventPage(),
        events: [makeEvent("event-2", 130)],
        cursor: "cursor-page-2",
      };
      fake.getEvents
        .mockResolvedValueOnce(firstPage)
        .mockResolvedValueOnce(secondPage);

      const page1 = await getContractEvents(
        { startLedger: 100, endLedger: 200, limit: 1 },
        asServer(fake),
      );
      const page2 = await getContractEvents(
        { cursor: page1.cursor, limit: 1 },
        asServer(fake),
      );

      expect(fake.getEvents).toHaveBeenNthCalledWith(1, {
        filters: [
          {
            type: "contract",
            contractIds: [TEST_CONTRACT_ID],
            topics: [[TOPIC_XDR]],
          },
        ],
        startLedger: 100,
        endLedger: 200,
        limit: 1,
      });
      expect(fake.getEvents).toHaveBeenNthCalledWith(2, {
        filters: [
          {
            type: "contract",
            contractIds: [TEST_CONTRACT_ID],
            topics: [[TOPIC_XDR]],
          },
        ],
        cursor: "cursor-page-1",
        limit: 1,
      });

      const ids = [...page1.events, ...page2.events].map((event) => event.id);
      expect(ids).toEqual(["event-1", "event-2"]);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("handles an empty second page during cursor pagination", async () => {
      const fake = makeFakeServer();
      const firstPage = {
        ...makeEventPage(),
        events: [makeEvent("event-1", 120)],
        cursor: "cursor-page-1",
      };
      const emptyPage = {
        ...makeEventPage(),
        events: [],
        cursor: "cursor-end",
      };
      fake.getEvents
        .mockResolvedValueOnce(firstPage)
        .mockResolvedValueOnce(emptyPage);

      const page1 = await getContractEvents(
        { startLedger: 100, endLedger: 200, limit: 1 },
        asServer(fake),
      );
      const page2 = await getContractEvents(
        { cursor: page1.cursor, limit: 1 },
        asServer(fake),
      );

      expect(page1.events).toHaveLength(1);
      expect(page2.events).toEqual([]);
      expect(fake.getEvents).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ cursor: "cursor-page-1", limit: 1 }),
      );
    });

    it("throws an RPC error when cursor continuation fails", async () => {
      const fake = makeFakeServer();
      const firstPage = {
        ...makeEventPage(),
        events: [makeEvent("event-1", 120)],
        cursor: "cursor-page-1",
      };
      fake.getEvents
        .mockResolvedValueOnce(firstPage)
        .mockRejectedValueOnce(new Error("cursor timeout"));

      const page1 = await getContractEvents(
        { startLedger: 100, endLedger: 200, limit: 1 },
        asServer(fake),
      );

      await expect(
        getContractEvents(
          { cursor: page1.cursor, limit: 1 },
          asServer(fake),
        ),
      ).rejects.toBeInstanceOf(SorobanRpcError);
      expect(page1.events).toHaveLength(1);
    });

    it("rejects a page limit outside the RPC range", async () => {
      const fake = makeFakeServer();

      await expect(
        getContractEvents({ startLedger: 10, limit: 0 }, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanRpcError);
      await expect(
        getContractEvents(
          { startLedger: 10, limit: MAX_EVENT_PAGE_LIMIT + 1 },
          asServer(fake),
        ),
      ).rejects.toBeInstanceOf(SorobanRpcError);

      expect(fake.getEvents).not.toHaveBeenCalled();
    });

    it("rejects inverted ledger bounds", async () => {
      const fake = makeFakeServer();

      await expect(
        getContractEvents(
          { startLedger: 200, endLedger: 100 },
          asServer(fake),
        ),
      ).rejects.toBeInstanceOf(SorobanRpcError);
    });

    it("rejects mixing a cursor with ledger bounds", async () => {
      const fake = makeFakeServer();
      const request = {
        cursor: "cursor-1",
        startLedger: 100,
      } as unknown as ContractEventsRequest;

      await expect(
        getContractEvents(request, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanRpcError);
    });

    it("throws an RPC error when event retrieval fails", async () => {
      const fake = makeFakeServer();
      fake.getEvents.mockRejectedValue(new Error("rpc error"));

      await expect(
        getContractEvents({ startLedger: 100 }, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanRpcError);
    });

    it("throws a decoding error for malformed event pages", async () => {
      const fake = makeFakeServer();
      fake.getEvents.mockResolvedValue({
        events: [],
        cursor: 123,
        latestLedger: 200,
        oldestLedger: 100,
      });

      await expect(
        getContractEvents({ startLedger: 100 }, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanDecodingError);
    });

    it("throws a decoding error when the events field is not an array", async () => {
      const fake = makeFakeServer();
      fake.getEvents.mockResolvedValue({
        events: "not-an-array",
        cursor: "cursor-1",
        latestLedger: 200,
        oldestLedger: 100,
      });

      await expect(
        getContractEvents({ startLedger: 100 }, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanDecodingError);
    });

    it("returns a page with valid and malformed event records for per-event rejection", async () => {
      const fake = makeFakeServer();
      const validEvent = makeEvent("event-1", 120);
      const malformedEvent = { id: 1, ledger: "bad", topic: [], value: undefined };
      const page = {
        ...makeEventPage(),
        events: [validEvent, malformedEvent],
        cursor: "cursor-mixed",
      };
      fake.getEvents.mockResolvedValue(page);

      const result = await getContractEvents(
        { startLedger: 100 },
        asServer(fake),
      );

      expect(result.events).toHaveLength(2);
      expect(result.events[0]).toBe(validEvent);
      expect(result.events[1]).toBe(malformedEvent);
    });
  });

  describe("simulateContractCall", () => {
    it("simulates an invocation and preserves an i128 value as bigint", async () => {
      const fake = makeFakeServer();
      const largeAmount = BigInt("9007199254740993");
      const retval = nativeToScVal(largeAmount, { type: "i128" });
      fake.simulateTransaction.mockResolvedValue({
        id: "sim-1",
        latestLedger: 500,
        events: [],
        minResourceFee: "100",
        result: { auth: [], retval },
      });

      const result = await simulateContractCall(
        {
          functionName: "get_agreement",
          args: [nativeToScVal("1", { type: "u64" })],
        },
        asServer(fake),
      );

      expect(result.functionName).toBe("get_agreement");
      expect(result.decoded).toBe(largeAmount);
      expect(typeof result.decoded).toBe("bigint");
      expect(result.latestLedger).toBe(500);
      expect(fake.simulateTransaction).toHaveBeenCalledTimes(1);
      expect(fake.sendTransaction).not.toHaveBeenCalled();

      const transaction = fake.simulateTransaction.mock.calls[0][0] as Transaction;
      expect(transaction.networkPassphrase).toBe(TEST_PASSPHRASE);
      expect(transaction.operations).toHaveLength(1);
      expect(typeof transaction.toXDR()).toBe("string");
    });

    it("throws a simulation error when the contract simulation fails", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockResolvedValue({
        id: "sim-1",
        latestLedger: 500,
        events: [],
        error: "Host function failed",
      });

      await expect(
        simulateContractCall({ functionName: "get_agreement" }, asServer(fake)),
      ).rejects.toThrow("Host function failed");
    });

    it("throws a simulation error when the SDK request rejects", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockRejectedValue(new Error("network down"));

      await expect(
        simulateContractCall({ functionName: "get_agreement" }, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanRpcError);
    });

    it("throws a decoding error for malformed simulation responses", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockResolvedValue(null);

      await expect(
        simulateContractCall({ functionName: "get_agreement" }, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanDecodingError);

      fake.simulateTransaction.mockResolvedValue({
        id: "sim-1",
        latestLedger: 500,
        events: [],
      });

      await expect(
        simulateContractCall({ functionName: "get_agreement" }, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanDecodingError);
    });

    it("rejects an empty function name", async () => {
      const fake = makeFakeServer();

      await expect(
        simulateContractCall({ functionName: "   " }, asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanSimulationError);
      expect(fake.simulateTransaction).not.toHaveBeenCalled();
    });

    it("rejects arguments that are not ScVal values", async () => {
      const fake = makeFakeServer();

      await expect(
        simulateContractCall(
          {
            functionName: "get_agreement",
            args: ["not-an-scval" as unknown as xdr.ScVal],
          },
          asServer(fake),
        ),
      ).rejects.toBeInstanceOf(SorobanSimulationError);
      expect(fake.simulateTransaction).not.toHaveBeenCalled();
    });
  });
});
