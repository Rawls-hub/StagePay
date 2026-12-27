// @vitest-environment node

import {
  Address,
  Contract,
  nativeToScVal,
  rpc,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AGREEMENT_CREATED_TOPIC,
  SorobanRpcError,
  SorobanSimulationError,
} from "./soroban";
import {
  AgreementDecodingError,
  InvalidAgreementIdError,
  decodeAgreementCreatedEvent,
  discoverAgreements,
  parseAgreementId,
  validateAgreementId,
} from "./agreements";

const TEST_CONTRACT_ID =
  "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const TEST_SAC_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TEST_RPC_URL = "https://soroban-testnet.stellar.org";
const TEST_PASSPHRASE = "Test SDF Network ; September 2015";

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const U64_MAX = "18446744073709551615";
const I128_MAX = "170141183460469231731687303715884105727";

type FakeServer = {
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

function makeFakeServer(): FakeServer {
  return {
    getEvents: vi.fn(),
    simulateTransaction: vi.fn(),
    sendTransaction: vi.fn(),
  };
}

function asServer(fake: FakeServer): rpc.Server {
  return fake as unknown as rpc.Server;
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

function makeDefaultValue(): xdr.ScVal {
  return makeValueMap([
    ["client", new Address(CLIENT).toScVal()],
    ["freelancer", new Address(FREELANCER).toScVal()],
    ["total_amount", nativeToScVal(BigInt("10000000"), { type: "i128" })],
  ]);
}

function makeTopic(agreementId = "1"): xdr.ScVal[] {
  return [
    nativeToScVal(AGREEMENT_CREATED_TOPIC, { type: "symbol" }),
    nativeToScVal(BigInt(agreementId), { type: "u64" }),
  ];
}

function makeEvent(
  overrides: Record<string, unknown> = {},
): rpc.Api.EventResponse {
  return {
    id: "event-1",
    type: "contract",
    ledger: 100,
    ledgerClosedAt: "2026-12-23T00:00:00Z",
    transactionIndex: 0,
    operationIndex: 0,
    txHash: "tx-hash",
    contractId: new Contract(TEST_CONTRACT_ID),
    topic: makeTopic("1"),
    value: makeDefaultValue(),
    ...overrides,
  } as unknown as rpc.Api.EventResponse;
}

function makePage(events: unknown[], cursor: string) {
  return {
    events,
    cursor,
    latestLedger: 30000,
    oldestLedger: 0,
    latestLedgerCloseTime: "1798058233",
    oldestLedgerCloseTime: "1797453434",
  };
}

function expectDecodeError(
  event: rpc.Api.EventResponse,
  expectedMessage: string,
): AgreementDecodingError {
  try {
    decodeAgreementCreatedEvent(event, TEST_CONTRACT_ID);
  } catch (error) {
    expect(error).toBeInstanceOf(AgreementDecodingError);
    expect((error as Error).message).toContain(expectedMessage);
    return error as AgreementDecodingError;
  }
  throw new Error("Expected decodeAgreementCreatedEvent to throw.");
}

describe("agreement discovery service", () => {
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

  describe("event decoding", () => {
    it("decodes agreement_created with large u64 and i128 values as strings", () => {
      const event = makeEvent({
        id: "event-large",
        ledger: 12345,
        topic: makeTopic(U64_MAX),
        value: makeValueMap([
          ["client", new Address(CLIENT).toScVal()],
          ["freelancer", new Address(FREELANCER).toScVal()],
          ["total_amount", nativeToScVal(BigInt(I128_MAX), { type: "i128" })],
        ]),
      });

      const decoded = decodeAgreementCreatedEvent(event, TEST_CONTRACT_ID);

      expect(decoded).toEqual({
        eventId: "event-large",
        contractId: TEST_CONTRACT_ID,
        ledger: 12345,
        agreementId: U64_MAX,
        client: CLIENT,
        freelancer: FREELANCER,
        totalAmount: I128_MAX,
      });
      expect(typeof decoded.agreementId).toBe("string");
      expect(typeof decoded.totalAmount).toBe("string");
    });

    it("extracts the agreement ID from topic index 1", () => {
      const event = makeEvent({
        topic: [
          nativeToScVal(AGREEMENT_CREATED_TOPIC, { type: "symbol" }),
          nativeToScVal(BigInt("9876543210"), { type: "u64" }),
        ],
      });

      const decoded = decodeAgreementCreatedEvent(event, TEST_CONTRACT_ID);
      expect(decoded.agreementId).toBe("9876543210");
    });

    it("rejects a string ScVal for topic 0 even when the text matches", () => {
      expectDecodeError(
        makeEvent({
          topic: [
            nativeToScVal(AGREEMENT_CREATED_TOPIC, { type: "string" }),
            nativeToScVal(BigInt("1"), { type: "u64" }),
          ],
        }),
        "topic 0 must be a symbol ScVal",
      );
    });

    it("rejects non-u64 ScVal types for topic 1", () => {
      const wrongTopicIds: xdr.ScVal[] = [
        nativeToScVal("1", { type: "string" }),
        nativeToScVal(BigInt("1"), { type: "i64" }),
        nativeToScVal(1, { type: "u32" }),
        nativeToScVal(BigInt("1"), { type: "u128" }),
        nativeToScVal(BigInt("1"), { type: "i128" }),
      ];

      for (const wrongId of wrongTopicIds) {
        expectDecodeError(
          makeEvent({
            topic: [
              nativeToScVal(AGREEMENT_CREATED_TOPIC, { type: "symbol" }),
              wrongId,
            ],
          }),
          "u64 ScVal",
        );
      }
    });

    it("rejects non-i128 ScVal types for total_amount", () => {
      const wrongAmounts: xdr.ScVal[] = [
        nativeToScVal("100", { type: "string" }),
        nativeToScVal(BigInt("100"), { type: "u64" }),
        nativeToScVal(BigInt("100"), { type: "i64" }),
        nativeToScVal(100, { type: "u32" }),
        nativeToScVal(BigInt("100"), { type: "u128" }),
      ];

      for (const wrongAmount of wrongAmounts) {
        expectDecodeError(
          makeEvent({
            value: makeValueMap([
              ["client", new Address(CLIENT).toScVal()],
              ["freelancer", new Address(FREELANCER).toScVal()],
              ["total_amount", wrongAmount],
            ]),
          }),
          "i128 ScVal",
        );
      }
    });

    it("rejects malformed topics", () => {
      expectDecodeError(
        makeEvent({ topic: makeTopic("1").slice(0, 1) }),
        "exactly two topics",
      );
      expectDecodeError(
        makeEvent({
          topic: [
            nativeToScVal("other_event", { type: "symbol" }),
            nativeToScVal(BigInt("1"), { type: "u64" }),
          ],
        }),
        "not agreement_created",
      );
      expectDecodeError(
        makeEvent({
          topic: [
            nativeToScVal(AGREEMENT_CREATED_TOPIC, { type: "symbol" }),
            nativeToScVal("not-a-u64", { type: "string" }),
          ],
        }),
        "u64",
      );
      expectDecodeError(
        makeEvent({
          topic: [
            ...makeTopic("1"),
            nativeToScVal("extra", { type: "symbol" }),
          ],
        }),
        "exactly two topics",
      );
    });

    it("rejects malformed address values", () => {
      const wrongClientType = makeValueMap([
        ["client", nativeToScVal(CLIENT, { type: "string" })],
        ["freelancer", new Address(FREELANCER).toScVal()],
        ["total_amount", nativeToScVal(BigInt("10"), { type: "i128" })],
      ]);
      expectDecodeError(
        makeEvent({ value: wrongClientType }),
        "client must be an address ScVal",
      );

      const invalidClient = makeValueMap([
        ["client", new Address(TEST_CONTRACT_ID).toScVal()],
        ["freelancer", new Address(FREELANCER).toScVal()],
        ["total_amount", nativeToScVal(BigInt("10"), { type: "i128" })],
      ]);
      expectDecodeError(
        makeEvent({ value: invalidClient }),
        "client is not a valid Stellar address",
      );

      const invalidFreelancer = makeValueMap([
        ["client", new Address(CLIENT).toScVal()],
        ["freelancer", new Address(TEST_CONTRACT_ID).toScVal()],
        ["total_amount", nativeToScVal(BigInt("10"), { type: "i128" })],
      ]);
      expectDecodeError(
        makeEvent({ value: invalidFreelancer }),
        "freelancer is not a valid Stellar address",
      );
    });

    it("rejects malformed amount values", () => {
      const missing = makeValueMap([
        ["client", new Address(CLIENT).toScVal()],
        ["freelancer", new Address(FREELANCER).toScVal()],
      ]);
      expectDecodeError(
        makeEvent({ value: missing }),
        "missing total_amount",
      );

      const notBigInt = makeValueMap([
        ["client", new Address(CLIENT).toScVal()],
        ["freelancer", new Address(FREELANCER).toScVal()],
        ["total_amount", nativeToScVal("100", { type: "string" })],
      ]);
      expectDecodeError(makeEvent({ value: notBigInt }), "must be an i128");

      const zero = makeValueMap([
        ["client", new Address(CLIENT).toScVal()],
        ["freelancer", new Address(FREELANCER).toScVal()],
        ["total_amount", nativeToScVal(BigInt("0"), { type: "i128" })],
      ]);
      expectDecodeError(makeEvent({ value: zero }), "positive i128 range");

      const negative = makeValueMap([
        ["client", new Address(CLIENT).toScVal()],
        ["freelancer", new Address(FREELANCER).toScVal()],
        ["total_amount", nativeToScVal(BigInt("-5"), { type: "i128" })],
      ]);
      expectDecodeError(
        makeEvent({ value: negative }),
        "positive i128 range",
      );
    });

    it("rejects malformed event values and metadata", () => {
      expectDecodeError(
        makeEvent({ value: nativeToScVal(5, { type: "u32" }) }),
        "must be a map",
      );
      expectDecodeError(
        makeEvent({
          value: makeValueMap([
            ["client", new Address(CLIENT).toScVal()],
            ["total_amount", nativeToScVal(BigInt("10"), { type: "i128" })],
          ]),
        }),
        "missing freelancer",
      );

      const badId = expectDecodeError(
        makeEvent({ id: "" }),
        "valid event ID",
      );
      expect(badId.eventId).toBeUndefined();

      const badLedger = expectDecodeError(
        makeEvent({ ledger: 0 }),
        "valid ledger sequence",
      );
      expect(badLedger.ledger).toBeUndefined();

      expectDecodeError(
        makeEvent({ type: "system" }),
        "not a contract event",
      );
      expectDecodeError(
        makeEvent({ ledgerClosedAt: "" }),
        "close time",
      );
      expectDecodeError(makeEvent({ txHash: "" }), "transaction hash");
      expectDecodeError(
        makeEvent({ transactionIndex: -1 }),
        "transaction index",
      );
      expectDecodeError(makeEvent({ operationIndex: 1.5 }), "operation index");
      expectDecodeError(
        makeEvent({ contractId: new Contract(TEST_SAC_ID) }),
        "different contract",
      );
      expectDecodeError(
        makeEvent({ contractId: undefined }),
        "missing a contract ID",
      );
    });
  });

  describe("ledger-window scanning", () => {
    it("scans multiple non-overlapping windows and resumes at the exclusive end", async () => {
      const fake = makeFakeServer();
      const pages: Record<number, ReturnType<typeof makePage>> = {
        100: makePage(
          [
            makeEvent({
              id: "event-1",
              ledger: 100,
              topic: makeTopic("1"),
            }),
          ],
          "cursor-100",
        ),
        10100: makePage(
          [
            makeEvent({
              id: "event-2",
              ledger: 10100,
              topic: makeTopic("2"),
            }),
          ],
          "cursor-10100",
        ),
        20100: makePage(
          [
            makeEvent({
              id: "event-3",
              ledger: 24999,
              topic: makeTopic("3"),
            }),
          ],
          "cursor-20100",
        ),
      };

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger !== undefined) {
          const page = pages[req.startLedger];
          if (!page) throw new Error(`unexpected start ${req.startLedger}`);
          return page;
        }
        return makePage([], `${req.cursor}-end`);
      });

      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 25000,
        limit: 100,
        server: asServer(fake),
      });

      const rangeRequests = fake.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .filter((req) => req.startLedger !== undefined);

      expect(
        rangeRequests.map((req) => [req.startLedger, req.endLedger]),
      ).toEqual([
        [100, 10100],
        [10100, 20100],
        [20100, 25000],
      ]);
      expect(result.agreements.map((item) => item.agreementId)).toEqual([
        "1",
        "2",
        "3",
      ]);
      expect(result.agreements.map((item) => item.ledger)).toEqual([
        100, 10100, 24999,
      ]);
      expect(result.rejectedEvents).toEqual([]);
    });

    it("respects exact window boundaries and discards events outside the window", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 1000) {
          return makePage(
            [
              makeEvent({
                id: "event-before",
                ledger: 999,
                topic: makeTopic("99"),
              }),
              makeEvent({
                id: "event-start",
                ledger: 1000,
                topic: makeTopic("1"),
              }),
            ],
            "cursor-first-window",
          );
        }
        if (req.cursor === "cursor-first-window") {
          return makePage(
            [
              makeEvent({
                id: "event-before-end",
                ledger: 10999,
                topic: makeTopic("2"),
              }),
              makeEvent({
                id: "event-at-end",
                ledger: 11000,
                topic: makeTopic("3"),
              }),
            ],
            "cursor-crossed",
          );
        }
        if (req.startLedger === 11000) {
          return makePage(
            [
              makeEvent({
                id: "event-at-end",
                ledger: 11000,
                topic: makeTopic("3"),
              }),
              makeEvent({
                id: "event-last-inside",
                ledger: 20999,
                topic: makeTopic("4"),
              }),
            ],
            "cursor-second-window",
          );
        }
        if (req.cursor === "cursor-second-window") {
          return makePage(
            [
              makeEvent({
                id: "event-at-final-end",
                ledger: 21000,
                topic: makeTopic("5"),
              }),
            ],
            "cursor-final",
          );
        }
        return makePage([], "cursor-empty");
      });

      const result = await discoverAgreements({
        fromLedger: 1000,
        toLedger: 21000,
        limit: 2,
        server: asServer(fake),
      });

      expect(result.agreements.map((item) => item.agreementId)).toEqual([
        "1",
        "2",
        "3",
        "4",
      ]);
      expect(result.agreements.map((item) => item.ledger)).toEqual([
        1000, 10999, 11000, 20999,
      ]);

      const rangeRequests = fake.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .filter((req) => req.startLedger !== undefined);
      expect(
        rangeRequests.map((req) => [req.startLedger, req.endLedger]),
      ).toEqual([
        [1000, 11000],
        [11000, 21000],
      ]);
    });

    it("deduplicates by event ID and agreement ID across pages and windows", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 100) {
          return makePage(
            [
              makeEvent({
                id: "dup-event",
                ledger: 110,
                topic: makeTopic("1"),
              }),
              makeEvent({
                id: "dup-event",
                ledger: 110,
                topic: makeTopic("1"),
              }),
              makeEvent({
                id: "same-agreement",
                ledger: 120,
                topic: makeTopic("1"),
              }),
              makeEvent({
                id: "agreement-2",
                ledger: 130,
                topic: makeTopic("2"),
              }),
            ],
            "cursor-1",
          );
        }
        if (req.cursor === "cursor-1") {
          return makePage(
            [
              makeEvent({
                id: "dup-event",
                ledger: 140,
                topic: makeTopic("1"),
              }),
              makeEvent({
                id: "agreement-3",
                ledger: 150,
                topic: makeTopic("3"),
              }),
            ],
            "cursor-2",
          );
        }
        return makePage([], "cursor-end");
      });

      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 200,
        limit: 2,
        server: asServer(fake),
      });

      expect(result.agreements.map((item) => item.agreementId)).toEqual([
        "1",
        "2",
        "3",
      ]);
      expect(result.agreements.map((item) => item.eventId)).toEqual([
        "dup-event",
        "agreement-2",
        "agreement-3",
      ]);
    });

    it("rejects malformed events without stopping the scan", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 100) {
          return makePage(
            [
              makeEvent({
                id: "good-event",
                ledger: 110,
                topic: makeTopic("1"),
              }),
              makeEvent({
                id: "bad-topic",
                ledger: 120,
                topic: [
                  nativeToScVal("wrong_topic", { type: "symbol" }),
                  nativeToScVal(BigInt("2"), { type: "u64" }),
                ],
              }),
              makeEvent({
                id: "bad-address",
                ledger: 130,
                topic: makeTopic("3"),
                value: makeValueMap([
                  ["client", nativeToScVal("bad", { type: "string" })],
                  ["freelancer", new Address(FREELANCER).toScVal()],
                  ["total_amount", nativeToScVal(BigInt("5"), { type: "i128" })],
                ]),
              }),
              makeEvent({
                id: "bad-amount",
                ledger: 140,
                topic: makeTopic("4"),
                value: makeValueMap([
                  ["client", new Address(CLIENT).toScVal()],
                  ["freelancer", new Address(FREELANCER).toScVal()],
                  ["total_amount", nativeToScVal(BigInt("-5"), { type: "i128" })],
                ]),
              }),
            ],
            "cursor-1",
          );
        }
        return makePage([], "cursor-end");
      });

      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 200,
        limit: 4,
        server: asServer(fake),
      });

      expect(result.agreements.map((item) => item.eventId)).toEqual([
        "good-event",
      ]);
      expect(result.rejectedEvents).toHaveLength(3);
      expect(result.rejectedEvents.map((item) => item.eventId)).toEqual([
        "bad-topic",
        "bad-address",
        "bad-amount",
      ]);
      expect(result.rejectedEvents.map((item) => item.ledger)).toEqual([
        120, 130, 140,
      ]);
      for (const rejected of result.rejectedEvents) {
        expect(rejected.error).toBeInstanceOf(AgreementDecodingError);
      }
    });

    it("rejects malformed event metadata during a scan and keeps valid events", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 100) {
          return makePage(
            [
              makeEvent({
                id: "good-event",
                ledger: 110,
                topic: makeTopic("1"),
              }),
              makeEvent({ id: "", ledger: 120, topic: makeTopic("2") }),
              makeEvent({
                id: "bad-ledger",
                ledger: "not-a-number" as unknown as number,
                topic: makeTopic("3"),
              }),
              makeEvent({
                id: "bad-topic",
                ledger: 130,
                topic: "not-an-array",
              }),
              makeEvent({ id: "bad-hash", ledger: 140, txHash: "" }),
              makeEvent({ id: "missing-value", ledger: 150, value: undefined }),
            ],
            "cursor-mixed",
          );
        }
        return makePage([], "cursor-end");
      });

      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 200,
        limit: 6,
        server: asServer(fake),
      });

      expect(result.agreements.map((item) => item.eventId)).toEqual([
        "good-event",
      ]);
      expect(result.agreements.map((item) => item.agreementId)).toEqual(["1"]);
      expect(result.rejectedEvents.map((item) => item.eventId)).toEqual([
        undefined,
        "bad-ledger",
        "bad-topic",
        "bad-hash",
        "missing-value",
      ]);
      for (const rejected of result.rejectedEvents) {
        expect(rejected.error).toBeInstanceOf(AgreementDecodingError);
        expect(rejected.error.message.length).toBeGreaterThan(0);
      }
      expect(result.rejectedEvents[0].error.message).toContain(
        "valid event ID",
      );
      expect(result.rejectedEvents[1].error.message).toContain(
        "valid ledger sequence",
      );
      expect(result.rejectedEvents[2].error.message).toContain(
        "exactly two topics",
      );
      expect(result.rejectedEvents[3].error.message).toContain(
        "valid transaction hash",
      );
      expect(result.rejectedEvents[4].error.message).toContain("must be a map");
    });

    it("stops pagination when a non-empty page returns an empty cursor", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 100) {
          return makePage(
            [
              makeEvent({
                id: "event-1",
                ledger: 110,
                topic: makeTopic("1"),
              }),
            ],
            "",
          );
        }
        if (req.startLedger === 10100) {
          return makePage(
            [
              makeEvent({
                id: "event-2",
                ledger: 10110,
                topic: makeTopic("2"),
              }),
            ],
            "cursor-window-2",
          );
        }
        return makePage([], "cursor-end");
      });

      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 20000,
        limit: 1,
        server: asServer(fake),
      });

      expect(result.agreements.map((item) => item.agreementId)).toEqual([
        "1",
        "2",
      ]);

      const requests = fake.getEvents.mock.calls.map(
        (call) => call[0] as EventsRequest,
      );
      expect(requests.map((req) => req.startLedger ?? req.cursor)).toEqual([
        100,
        10100,
        "cursor-window-2",
      ]);
      expect(requests.every((req) => req.cursor !== "")).toBe(true);
    });

    it("throws an RPC error at the 1,000-page safety limit", async () => {
      const fake = makeFakeServer();
      let pageNumber = 0;

      fake.getEvents.mockImplementation(async () => {
        pageNumber += 1;
        return makePage(
          [
            makeEvent({
              id: `rejected-event-${pageNumber}`,
              ledger: 110,
              type: "system",
            }),
          ],
          `cursor-${pageNumber}`,
        );
      });

      await expect(
        discoverAgreements({
          fromLedger: 100,
          toLedger: 200,
          limit: 1,
          server: asServer(fake),
        }),
      ).rejects.toThrow(/1000 pages/);
      expect(fake.getEvents).toHaveBeenCalledTimes(1000);
    });

    it("deduplicates events across separate ledger windows", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 100) {
          return makePage(
            [
              makeEvent({
                id: "event-1",
                ledger: 110,
                topic: makeTopic("1"),
              }),
            ],
            "cursor-window-1",
          );
        }
        if (req.startLedger === 10100) {
          return makePage(
            [
              makeEvent({
                id: "event-1",
                ledger: 10110,
                topic: makeTopic("1"),
              }),
              makeEvent({
                id: "event-duplicate-agreement",
                ledger: 10120,
                topic: makeTopic("1"),
              }),
              makeEvent({
                id: "event-3",
                ledger: 10130,
                topic: makeTopic("3"),
              }),
            ],
            "cursor-window-2",
          );
        }
        return makePage([], "cursor-end");
      });

      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 10200,
        limit: 5,
        server: asServer(fake),
      });

      expect(result.agreements.map((item) => item.eventId)).toEqual([
        "event-1",
        "event-3",
      ]);
      expect(result.agreements.map((item) => item.agreementId)).toEqual([
        "1",
        "3",
      ]);
      expect(result.rejectedEvents).toEqual([]);
      const rangeRequests = fake.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .filter((req) => req.startLedger !== undefined);
      expect(
        rangeRequests.map((req) => [req.startLedger, req.endLedger]),
      ).toEqual([
        [100, 10100],
        [10100, 10200],
      ]);
    });

    it("handles empty pages without skipping to the next window incorrectly", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 100) {
          return makePage([], "cursor-empty-1");
        }
        if (req.startLedger === 10100) {
          return makePage(
            [
              makeEvent({
                id: "event-window-2",
                ledger: 10100,
                topic: makeTopic("2"),
              }),
            ],
            "cursor-window-2",
          );
        }
        return makePage([], "cursor-empty");
      });

      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 10200,
        limit: 100,
        server: asServer(fake),
      });

      expect(result.agreements.map((item) => item.agreementId)).toEqual(["2"]);
      const rangeRequests = fake.getEvents.mock.calls
        .map((call) => call[0] as EventsRequest)
        .filter((req) => req.startLedger !== undefined);
      expect(
        rangeRequests.map((req) => [req.startLedger, req.endLedger]),
      ).toEqual([
        [100, 10100],
        [10100, 10200],
      ]);
    });

    it("does not treat a short page as the end of a window", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 100) {
          return makePage(
            [
              makeEvent({
                id: "event-1",
                ledger: 110,
                topic: makeTopic("1"),
              }),
            ],
            "cursor-short",
          );
        }
        if (req.cursor === "cursor-short") {
          return makePage(
            [
              makeEvent({
                id: "event-2",
                ledger: 120,
                topic: makeTopic("2"),
              }),
            ],
            "cursor-short-end",
          );
        }
        return makePage([], "cursor-end");
      });

      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 200,
        limit: 100,
        server: asServer(fake),
      });

      expect(result.agreements.map((item) => item.agreementId)).toEqual([
        "1",
        "2",
      ]);
      expect(fake.getEvents).toHaveBeenCalledTimes(3);
    });

    it("throws an RPC error when a cursor repeats before the window completes", async () => {
      const fake = makeFakeServer();

      fake.getEvents.mockImplementation(async (request: unknown) => {
        const req = request as EventsRequest;
        if (req.startLedger === 100) {
          return makePage(
            [
              makeEvent({
                id: "event-1",
                ledger: 110,
                topic: makeTopic("1"),
              }),
            ],
            "same-cursor",
          );
        }
        return makePage(
          [
            makeEvent({
              id: "event-2",
              ledger: 120,
              topic: makeTopic("2"),
            }),
          ],
          "same-cursor",
        );
      });

      await expect(
        discoverAgreements({
          fromLedger: 100,
          toLedger: 200,
          limit: 1,
          server: asServer(fake),
        }),
      ).rejects.toBeInstanceOf(SorobanRpcError);
      expect(fake.getEvents).toHaveBeenCalledTimes(2);
    });

    it("propagates RPC failures as SorobanRpcError", async () => {
      const fake = makeFakeServer();
      fake.getEvents.mockRejectedValue(new Error("rpc unavailable"));

      await expect(
        discoverAgreements({
          fromLedger: 100,
          toLedger: 200,
          limit: 100,
          server: asServer(fake),
        }),
      ).rejects.toBeInstanceOf(SorobanRpcError);
    });

    it("rejects invalid ledger ranges", async () => {
      const fake = makeFakeServer();

      await expect(
        discoverAgreements({
          fromLedger: 0,
          toLedger: 100,
          server: asServer(fake),
        }),
      ).rejects.toBeInstanceOf(RangeError);
      await expect(
        discoverAgreements({
          fromLedger: 200,
          toLedger: 100,
          server: asServer(fake),
        }),
      ).rejects.toBeInstanceOf(RangeError);
      expect(fake.getEvents).not.toHaveBeenCalled();
    });

    it("returns an empty result for an empty ledger range", async () => {
      const fake = makeFakeServer();
      const result = await discoverAgreements({
        fromLedger: 100,
        toLedger: 100,
        server: asServer(fake),
      });

      expect(result).toEqual({
        agreements: [],
        rejectedEvents: [],
        fromLedger: 100,
        toLedger: 100,
      });
      expect(fake.getEvents).not.toHaveBeenCalled();
    });
  });

  describe("agreement ID validation", () => {
    it("canonicalises valid decimal u64 IDs", () => {
      expect(parseAgreementId(" 00042 ")).toBe("42");
      expect(parseAgreementId("0")).toBe("0");
      expect(parseAgreementId("0000")).toBe("0");
      expect(parseAgreementId(U64_MAX)).toBe(U64_MAX);
      expect(parseAgreementId(`000${U64_MAX}`)).toBe(U64_MAX);
    });

    it("rejects invalid and overflowing agreement IDs", () => {
      for (const invalid of [
        "",
        "   ",
        "-1",
        "+1",
        "0x10",
        "1.5",
        "abc",
        "1e3",
        "18446744073709551616",
        `00018446744073709551616`,
      ]) {
        expect(() => parseAgreementId(invalid)).toThrow(
          InvalidAgreementIdError,
        );
      }
    });

    it("validates an existing agreement with a read-only simulation", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockResolvedValue({
        id: "sim-1",
        latestLedger: 500,
        events: [],
        result: {
          auth: [],
          retval: nativeToScVal(BigInt("0"), { type: "u64" }),
        },
      });

      await expect(
        validateAgreementId(" 00042 ", asServer(fake)),
      ).resolves.toEqual({ exists: true, id: "42" });

      expect(fake.simulateTransaction).toHaveBeenCalledTimes(1);
      expect(fake.sendTransaction).not.toHaveBeenCalled();
    });

    it("encodes get_agreement with a u64 ScVal argument in the simulated transaction", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockResolvedValue({
        id: "sim-encoding",
        latestLedger: 500,
        events: [],
        result: {
          auth: [],
          retval: nativeToScVal(BigInt("0"), { type: "u64" }),
        },
      });

      await validateAgreementId(U64_MAX, asServer(fake));

      const transaction = fake.simulateTransaction.mock.calls[0][0] as Transaction;
      expect(transaction.operations).toHaveLength(1);
      const operation = transaction.operations[0] as unknown as {
        type: string;
        func: {
          type: string;
          invokeContract: {
            functionName: { toString(): string };
            args: xdr.ScVal[];
          };
        };
      };

      expect(operation.type).toBe("invokeHostFunction");
      expect(operation.func.type).toBe("hostFunctionTypeInvokeContract");
      const invoke = operation.func.invokeContract;
      expect(invoke.functionName.toString()).toBe("get_agreement");
      expect(invoke.args).toHaveLength(1);
      const arg = invoke.args[0] as { type: string; value: unknown };
      expect(arg.type).toBe("scvU64");
      expect(arg.value).toBe(BigInt(U64_MAX));
    });

    it("accepts a valid u64 max agreement ID for validation", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockResolvedValue({
        id: "sim-max",
        latestLedger: 500,
        events: [],
        result: {
          auth: [],
          retval: nativeToScVal(BigInt(U64_MAX), { type: "u64" }),
        },
      });

      await expect(
        validateAgreementId(U64_MAX, asServer(fake)),
      ).resolves.toEqual({ exists: true, id: U64_MAX });
    });

    it("returns not_found for contract NotFound error code 21", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockResolvedValue({
        id: "sim-2",
        latestLedger: 500,
        events: [],
        error: "HostError: Error(Contract, #21)",
      });

      await expect(
        validateAgreementId("7", asServer(fake)),
      ).resolves.toEqual({
        exists: false,
        id: "7",
        reason: "not_found",
      });
    });

    it("throws other contract simulation errors", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockResolvedValue({
        id: "sim-3",
        latestLedger: 500,
        events: [],
        error: "HostError: Error(Contract, #1)",
      });

      await expect(
        validateAgreementId("7", asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanSimulationError);
    });

    it("throws an RPC error when simulation fails", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockRejectedValue(new Error("timeout"));

      await expect(
        validateAgreementId("7", asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanRpcError);
    });

    it("rejects an invalid ID before calling the RPC", async () => {
      const fake = makeFakeServer();

      await expect(
        validateAgreementId("0x10", asServer(fake)),
      ).rejects.toBeInstanceOf(InvalidAgreementIdError);
      expect(fake.simulateTransaction).not.toHaveBeenCalled();
    });
  });
});
