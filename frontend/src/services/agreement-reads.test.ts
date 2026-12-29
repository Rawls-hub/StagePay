// @vitest-environment node

import {
  Address,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Agreement, Dispute, Milestone } from "@/types/agreement";
import {
  AgreementReadDecodingError,
  getAccounting,
  getAgreement,
  getDispute,
  getMilestones,
} from "./agreement-reads";
import { InvalidAgreementIdError } from "./agreements";
import {
  SorobanDecodingError,
  SorobanRpcError,
  SorobanSimulationError,
} from "./soroban";

const TEST_CONTRACT_ID =
  "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const TEST_SAC_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TEST_RPC_URL = "https://soroban-testnet.stellar.org";
const TEST_PASSPHRASE = "Test SDF Network ; September 2015";

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const RESOLVER = Keypair.random().publicKey();

const U64_MAX = "18446744073709551615";
const I128_MAX = "170141183460469231731687303715884105727";

type FakeServer = {
  simulateTransaction: ReturnType<typeof vi.fn>;
  sendTransaction: ReturnType<typeof vi.fn>;
};

function makeFakeServer(): FakeServer {
  return {
    simulateTransaction: vi.fn(),
    sendTransaction: vi.fn(),
  };
}

function asServer(fake: FakeServer): rpc.Server {
  return fake as unknown as rpc.Server;
}

function queueRetval(fake: FakeServer, retval: xdr.ScVal): void {
  fake.simulateTransaction.mockResolvedValue({
    id: "sim-1",
    latestLedger: 500,
    events: [],
    result: { auth: [], retval },
  });
}

function queueContractError(fake: FakeServer, code: number): void {
  fake.simulateTransaction.mockResolvedValue({
    id: "sim-error",
    latestLedger: 500,
    events: [],
    error: `HostError: Error(Contract, #${code})`,
  });
}

function u64(value: string): xdr.ScVal {
  return nativeToScVal(BigInt(value), { type: "u64" });
}

function i128(value: string): xdr.ScVal {
  return nativeToScVal(BigInt(value), { type: "i128" });
}

function u32(value: number): xdr.ScVal {
  return nativeToScVal(value, { type: "u32" });
}

function address(value: string): xdr.ScVal {
  return new Address(value).toScVal();
}

function symbol(value: string): xdr.ScVal {
  return xdr.ScVal.scvSymbol(value);
}

function unionVariant(variant: string): xdr.ScVal {
  return xdr.ScVal.scvVec([symbol(variant)]);
}

function bytes32(fill: number | Uint8Array): xdr.ScVal {
  const bytes =
    fill instanceof Uint8Array
      ? fill
      : Uint8Array.from({ length: 32 }, () => fill);
  return xdr.ScVal.scvBytes(bytes);
}

function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function sequenceBytes(): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, index) => index);
}

function makeStruct(
  values: Record<string, xdr.ScVal | undefined>,
): xdr.ScVal {
  const entries = Object.entries(values)
    .filter((entry): entry is [string, xdr.ScVal] => entry[1] !== undefined)
    .map(
      ([key, val]) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(key),
          val,
        }),
    );
  return xdr.ScVal.scvMap(entries);
}

function makeAgreementFields(
  overrides: Record<string, xdr.ScVal | undefined> = {},
): xdr.ScVal {
  const base: Record<string, xdr.ScVal | undefined> = {
    id: u64("7"),
    client: address(CLIENT),
    freelancer: address(FREELANCER),
    resolver: address(RESOLVER),
    total_amount: i128("10000000"),
    total_deposited: i128("0"),
    released_total: i128("0"),
    refunded_total: i128("0"),
    terminal_amount_total: i128("0"),
    status: unionVariant("Created"),
    milestone_count: u32(1),
    terminal_count: u32(0),
    open_disputes: u32(0),
    scope_count: u32(0),
    pending_scope_id: xdr.ScVal.scvVoid(),
    cancel_requester: xdr.ScVal.scvVoid(),
    created_at: u64("1700000000"),
    accepted_at: u64("0"),
  };
  return makeStruct({ ...base, ...overrides });
}

function makeDisputeFields(
  overrides: Record<string, xdr.ScVal | undefined> = {},
): xdr.ScVal {
  const base: Record<string, xdr.ScVal | undefined> = {
    opener: address(CLIENT),
    reason_hash: bytes32(0xab),
    opened_at: u64("1700000500"),
    resolved: xdr.ScVal.scvBool(false),
    client_amount: i128("0"),
    freelancer_amount: i128("0"),
    resolved_at: u64("0"),
  };
  return makeStruct({ ...base, ...overrides });
}

function makeMilestoneFields(
  overrides: Record<string, xdr.ScVal | undefined> = {},
): xdr.ScVal {
  const base: Record<string, xdr.ScVal | undefined> = {
    amount: i128("5000000"),
    deliverable_hash: bytes32(0xcd),
    deadline: u64("1702592000"),
    status: unionVariant("Pending"),
    submission_hash: xdr.ScVal.scvVoid(),
    submitted_at: u64("0"),
    revision_count: u32(0),
    feedback_hash: xdr.ScVal.scvVoid(),
    revision_requested_at: u64("0"),
  };
  return makeStruct({ ...base, ...overrides });
}

async function expectDecodeError(
  promise: Promise<unknown>,
  expectedMessage: string,
): Promise<AgreementReadDecodingError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AgreementReadDecodingError);
    expect((error as Error).message).toContain(expectedMessage);
    return error as AgreementReadDecodingError;
  }
  throw new Error("Expected the read to reject with a decoding error.");
}

function readInvokeOperation(fake: FakeServer): {
  functionName: { toString(): string };
  args: xdr.ScVal[];
} {
  const transaction = fake.simulateTransaction.mock
    .calls[0][0] as Transaction;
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
  return operation.func.invokeContract;
}

describe("read-only agreement contract reads", () => {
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

  describe("getAgreement", () => {
    it("decodes a valid agreement and uses a read-only get_agreement simulation", async () => {
      const fake = makeFakeServer();
      queueRetval(fake, makeAgreementFields());

      const result = await getAgreement("7", asServer(fake));

      const expected: Agreement = {
        id: "7",
        client: CLIENT,
        freelancer: FREELANCER,
        resolver: RESOLVER,
        totalAmount: "10000000",
        totalDeposited: "0",
        releasedTotal: "0",
        refundedTotal: "0",
        terminalAmountTotal: "0",
        status: "Created",
        milestoneCount: 1,
        terminalCount: 0,
        openDisputes: 0,
        scopeCount: 0,
        pendingScopeId: null,
        cancelRequester: null,
        createdAt: "1700000000",
        acceptedAt: "0",
      };
      expect(result).toEqual({ status: "found", value: expected });
      expect(result.status).toBe("found");
      if (result.status === "found") {
        expect(typeof result.value.id).toBe("string");
      }

      expect(fake.simulateTransaction).toHaveBeenCalledTimes(1);
      expect(fake.sendTransaction).not.toHaveBeenCalled();
      const invoke = readInvokeOperation(fake);
      expect(invoke.functionName.toString()).toBe("get_agreement");
      expect(invoke.args).toHaveLength(1);
      expect(invoke.args[0].type).toBe("scvU64");
      expect(invoke.args[0].value).toBe(BigInt(7));
    });

    it("keeps large u64 and i128 values as exact strings and decodes present optionals", async () => {
      const fake = makeFakeServer();
      queueRetval(
        fake,
        makeAgreementFields({
          id: u64(U64_MAX),
          total_amount: i128(I128_MAX),
          total_deposited: i128(I128_MAX),
          released_total: i128(I128_MAX),
          refunded_total: i128(I128_MAX),
          terminal_amount_total: i128(I128_MAX),
          status: unionVariant("Active"),
          milestone_count: u32(20),
          terminal_count: u32(19),
          open_disputes: u32(2),
          scope_count: u32(50),
          pending_scope_id: u32(12),
          cancel_requester: address(FREELANCER),
          created_at: u64(U64_MAX),
          accepted_at: u64(U64_MAX),
        }),
      );

      const result = await getAgreement(` ${U64_MAX} `, asServer(fake));

      expect(result).toEqual({
        status: "found",
        value: {
          id: U64_MAX,
          client: CLIENT,
          freelancer: FREELANCER,
          resolver: RESOLVER,
          totalAmount: I128_MAX,
          totalDeposited: I128_MAX,
          releasedTotal: I128_MAX,
          refundedTotal: I128_MAX,
          terminalAmountTotal: I128_MAX,
          status: "Active",
          milestoneCount: 20,
          terminalCount: 19,
          openDisputes: 2,
          scopeCount: 50,
          pendingScopeId: 12,
          cancelRequester: FREELANCER,
          createdAt: U64_MAX,
          acceptedAt: U64_MAX,
        },
      });
      const invoke = readInvokeOperation(fake);
      expect(invoke.args[0].value).toBe(BigInt(U64_MAX));
    });

    it("returns not_found for contract NotFound error code 21", async () => {
      const fake = makeFakeServer();
      queueContractError(fake, 21);

      await expect(
        getAgreement(" 00042 ", asServer(fake)),
      ).resolves.toEqual({ status: "not_found", id: "42" });
      expect(fake.sendTransaction).not.toHaveBeenCalled();
    });

    it("throws other contract errors as SorobanSimulationError", async () => {
      const fake = makeFakeServer();
      queueContractError(fake, 1);

      await expect(
        getAgreement("7", asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanSimulationError);
    });

    it("throws RPC failures as SorobanRpcError", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockRejectedValue(new Error("timeout"));

      await expect(
        getAgreement("7", asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanRpcError);
    });

    it("throws SorobanDecodingError when the simulation response has no return value", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockResolvedValue({
        id: "sim-missing",
        latestLedger: 500,
        events: [],
        result: {},
      });

      await expect(
        getAgreement("7", asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanDecodingError);
    });

    it("rejects an invalid ID before calling the RPC", async () => {
      const fake = makeFakeServer();

      await expect(
        getAgreement("0x10", asServer(fake)),
      ).rejects.toBeInstanceOf(InvalidAgreementIdError);
      expect(fake.simulateTransaction).not.toHaveBeenCalled();
      expect(fake.sendTransaction).not.toHaveBeenCalled();
    });

    it("rejects malformed agreement return values", async () => {
      const cases: Array<{
        name: string;
        retval: xdr.ScVal;
        message: string;
      }> = [
        {
          name: "non-map return value",
          retval: u32(1),
          message: "Agreement must be a map ScVal",
        },
        {
          name: "missing required field",
          retval: makeAgreementFields({ client: undefined }),
          message: 'missing required field "client"',
        },
        {
          name: "unexpected field",
          retval: makeAgreementFields({ extra: u32(1) }),
          message: 'unexpected field "extra"',
        },
        {
          name: "wrong id ScVal type",
          retval: makeAgreementFields({ id: i128("7") }),
          message: "Agreement.id must be a u64 ScVal",
        },
        {
          name: "id mismatch with requested ID",
          retval: makeAgreementFields({ id: u64("8") }),
          message: "does not match the requested agreement ID",
        },
        {
          name: "address wrong ScVal type",
          retval: makeAgreementFields({
            client: nativeToScVal(CLIENT, { type: "string" }),
          }),
          message: "Agreement.client must be an address ScVal",
        },
        {
          name: "contract address instead of account address",
          retval: makeAgreementFields({ freelancer: address(TEST_CONTRACT_ID) }),
          message: "Agreement.freelancer is not a valid Stellar account address",
        },
        {
          name: "total_amount wrong ScVal type",
          retval: makeAgreementFields({ total_amount: u64("10") }),
          message: "Agreement.total_amount must be an i128 ScVal",
        },
        {
          name: "zero total_amount",
          retval: makeAgreementFields({ total_amount: i128("0") }),
          message: "Agreement.total_amount must be a positive i128 amount",
        },
        {
          name: "negative cumulative amount",
          retval: makeAgreementFields({ released_total: i128("-1") }),
          message:
            "Agreement.released_total must be a non-negative i128 amount",
        },
        {
          name: "unknown status enum variant",
          retval: makeAgreementFields({ status: unionVariant("Open") }),
          message: 'Agreement.status has unknown enum variant "Open"',
        },
        {
          name: "status wrong ScVal type",
          retval: makeAgreementFields({
            status: nativeToScVal("Active", { type: "string" }),
          }),
          message: "Agreement.status must be a union vector ScVal",
        },
        {
          name: "count wrong ScVal type",
          retval: makeAgreementFields({ milestone_count: u64("1") }),
          message: "Agreement.milestone_count must be a u32 ScVal",
        },
        {
          name: "pending_scope_id wrong option value",
          retval: makeAgreementFields({ pending_scope_id: u64("1") }),
          message: "Agreement.pending_scope_id must be a u32 ScVal",
        },
        {
          name: "cancel_requester wrong option value",
          retval: makeAgreementFields({ cancel_requester: u64("1") }),
          message: "Agreement.cancel_requester must be an address ScVal",
        },
        {
          name: "timestamp wrong ScVal type",
          retval: makeAgreementFields({ created_at: u32(1) }),
          message: "Agreement.created_at must be a u64 ScVal",
        },
      ];

      for (const testCase of cases) {
        const fake = makeFakeServer();
        queueRetval(fake, testCase.retval);
        await expectDecodeError(
          getAgreement("7", asServer(fake)),
          testCase.message,
        );
        expect(fake.sendTransaction).not.toHaveBeenCalled();
      }
    });

    it("rejects duplicate struct fields as a decoding error", async () => {
      const fake = makeFakeServer();
      const duplicateKeyMap = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("id"),
          val: u64("7"),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("id"),
          val: u64("7"),
        }),
      ]);
      queueRetval(fake, duplicateKeyMap);

      await expectDecodeError(
        getAgreement("7", asServer(fake)),
        "Could not decode the get_agreement return value",
      );
    });
  });

  describe("getMilestones", () => {
    it("decodes a valid milestone vector with nullable hashes and exact strings", async () => {
      const fake = makeFakeServer();
      const milestoneZeroHex = hexOf(sequenceBytes());
      const feedbackHex = hexOf(
        Uint8Array.from({ length: 32 }, () => 0xab),
      );
      const secondSubmissionHex = hexOf(
        Uint8Array.from({ length: 32 }, () => 0),
      );
      const secondDeliverableHex = hexOf(
        Uint8Array.from({ length: 32 }, () => 0xcd),
      );

      queueRetval(
        fake,
        xdr.ScVal.scvVec([
          makeMilestoneFields({
            amount: i128(I128_MAX),
            deliverable_hash: bytes32(sequenceBytes()),
            deadline: u64(U64_MAX),
            status: unionVariant("RevisionRequested"),
            submission_hash: xdr.ScVal.scvVoid(),
            submitted_at: u64("0"),
            revision_count: u32(3),
            feedback_hash: bytes32(
              Uint8Array.from({ length: 32 }, () => 0xab),
            ),
            revision_requested_at: u64(U64_MAX),
          }),
          makeMilestoneFields({
            amount: i128("1"),
            deliverable_hash: bytes32(
              Uint8Array.from({ length: 32 }, () => 0xcd),
            ),
            deadline: u64("1700000001"),
            status: unionVariant("Split"),
            submission_hash: bytes32(
              Uint8Array.from({ length: 32 }, () => 0),
            ),
            submitted_at: u64("1700000002"),
            revision_count: u32(0),
            feedback_hash: xdr.ScVal.scvVoid(),
            revision_requested_at: u64("0"),
          }),
        ]),
      );

      const result = await getMilestones("7", asServer(fake));

      const expected: Milestone[] = [
        {
          amount: I128_MAX,
          deliverableHash: milestoneZeroHex,
          deadline: U64_MAX,
          status: "RevisionRequested",
          submissionHash: null,
          submittedAt: "0",
          revisionCount: 3,
          feedbackHash: feedbackHex,
          revisionRequestedAt: U64_MAX,
        },
        {
          amount: "1",
          deliverableHash: secondDeliverableHex,
          deadline: "1700000001",
          status: "Split",
          submissionHash: secondSubmissionHex,
          submittedAt: "1700000002",
          revisionCount: 0,
          feedbackHash: null,
          revisionRequestedAt: "0",
        },
      ];
      expect(result).toEqual({ status: "found", value: expected });
      expect(milestoneZeroHex).toBe(milestoneZeroHex.toLowerCase());
      expect(feedbackHex).toContain("ab");

      expect(fake.simulateTransaction).toHaveBeenCalledTimes(1);
      expect(fake.sendTransaction).not.toHaveBeenCalled();
      const invoke = readInvokeOperation(fake);
      expect(invoke.functionName.toString()).toBe("get_milestones");
      expect(invoke.args).toHaveLength(1);
      expect(invoke.args[0].type).toBe("scvU64");
      expect(invoke.args[0].value).toBe(BigInt(7));
    });

    it("decodes an empty milestone vector", async () => {
      const fake = makeFakeServer();
      queueRetval(fake, xdr.ScVal.scvVec([]));

      await expect(getMilestones("7", asServer(fake))).resolves.toEqual({
        status: "found",
        value: [],
      });
    });

    it("returns not_found for contract NotFound error code 21", async () => {
      const fake = makeFakeServer();
      queueContractError(fake, 21);

      await expect(
        getMilestones(" 00007 ", asServer(fake)),
      ).resolves.toEqual({ status: "not_found", id: "7" });
    });

    it("throws other contract errors as SorobanSimulationError", async () => {
      const fake = makeFakeServer();
      queueContractError(fake, 22);

      await expect(
        getMilestones("7", asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanSimulationError);
    });

    it("throws RPC failures as SorobanRpcError", async () => {
      const fake = makeFakeServer();
      fake.simulateTransaction.mockRejectedValue(new Error("timeout"));

      await expect(
        getMilestones("7", asServer(fake)),
      ).rejects.toBeInstanceOf(SorobanRpcError);
    });

    it("rejects an invalid ID before calling the RPC", async () => {
      const fake = makeFakeServer();

      await expect(
        getMilestones("not-a-number", asServer(fake)),
      ).rejects.toBeInstanceOf(InvalidAgreementIdError);
      expect(fake.simulateTransaction).not.toHaveBeenCalled();
    });

    it("rejects malformed milestone return values", async () => {
      const cases: Array<{
        name: string;
        retval: xdr.ScVal;
        message: string;
      }> = [
        {
          name: "non-vector return value",
          retval: makeMilestoneFields(),
          message: "get_milestones return value must be a vector ScVal",
        },
        {
          name: "non-map milestone item",
          retval: xdr.ScVal.scvVec([u32(1)]),
          message: "Milestone[0] must be a map ScVal",
        },
        {
          name: "missing required field",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({ amount: undefined }),
          ]),
          message: 'missing required field "amount"',
        },
        {
          name: "unexpected field",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({ extra: u32(1) }),
          ]),
          message: 'unexpected field "extra"',
        },
        {
          name: "zero amount",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({ amount: i128("0") }),
          ]),
          message: "Milestone[0].amount must be a positive i128 amount",
        },
        {
          name: "negative amount",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({ amount: i128("-5") }),
          ]),
          message: "Milestone[0].amount must be a positive i128 amount",
        },
        {
          name: "hash too short",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({
              deliverable_hash: xdr.ScVal.scvBytes(new Uint8Array(31)),
            }),
          ]),
          message:
            "Milestone[0].deliverable_hash must contain exactly 32 bytes",
        },
        {
          name: "hash wrong ScVal type",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({
              deliverable_hash: nativeToScVal("ab".repeat(32), {
                type: "string",
              }),
            }),
          ]),
          message: "Milestone[0].deliverable_hash must be a bytes ScVal",
        },
        {
          name: "unknown milestone status",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({ status: unionVariant("Done") }),
          ]),
          message: 'Milestone[0].status has unknown enum variant "Done"',
        },
        {
          name: "status wrong ScVal type",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({
              status: nativeToScVal("Pending", { type: "string" }),
            }),
          ]),
          message: "Milestone[0].status must be a union vector ScVal",
        },
        {
          name: "optional hash wrong value type",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({ feedback_hash: u64("1") }),
          ]),
          message: "Milestone[0].feedback_hash must be a bytes ScVal",
        },
        {
          name: "optional hash too long",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({
              submission_hash: xdr.ScVal.scvBytes(new Uint8Array(33)),
            }),
          ]),
          message:
            "Milestone[0].submission_hash must contain exactly 32 bytes",
        },
        {
          name: "revision_count wrong ScVal type",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({ revision_count: u64("1") }),
          ]),
          message: "Milestone[0].revision_count must be a u32 ScVal",
        },
        {
          name: "deadline wrong ScVal type",
          retval: xdr.ScVal.scvVec([
            makeMilestoneFields({ deadline: u32(1) }),
          ]),
          message: "Milestone[0].deadline must be a u64 ScVal",
        },
      ];

      for (const testCase of cases) {
        const fake = makeFakeServer();
        queueRetval(fake, testCase.retval);
        await expectDecodeError(
          getMilestones("7", asServer(fake)),
          testCase.message,
        );
        expect(fake.sendTransaction).not.toHaveBeenCalled();
      }
    });
  });

  describe("enum union decoding", () => {
    it("decodes every AgreementStatus variant from a one-item union vector", async () => {
      const statuses = [
        "Created",
        "Accepted",
        "Active",
        "Completed",
        "Cancelled",
      ] as const;

      for (const status of statuses) {
        const fake = makeFakeServer();
        queueRetval(
          fake,
          makeAgreementFields({ status: unionVariant(status) }),
        );
        const result = await getAgreement("7", asServer(fake));
        expect(result.status).toBe("found");
        if (result.status === "found") {
          expect(result.value.status).toBe(status);
        }
        expect(fake.sendTransaction).not.toHaveBeenCalled();
      }
    });

    it("decodes every MilestoneStatus variant from a one-item union vector", async () => {
      const statuses = [
        "Pending",
        "Submitted",
        "RevisionRequested",
        "Disputed",
        "Released",
        "Refunded",
        "Split",
      ] as const;

      for (const status of statuses) {
        const fake = makeFakeServer();
        queueRetval(
          fake,
          xdr.ScVal.scvVec([
            makeMilestoneFields({ status: unionVariant(status) }),
          ]),
        );
        const result = await getMilestones("7", asServer(fake));
        expect(result.status).toBe("found");
        if (result.status === "found") {
          expect(result.value).toHaveLength(1);
          expect(result.value[0].status).toBe(status);
        }
        expect(fake.sendTransaction).not.toHaveBeenCalled();
      }
    });

    const malformedAgreementStatuses: Array<{
      name: string;
      status: xdr.ScVal;
      message: string;
    }> = [
      {
        name: "bare symbol",
        status: symbol("Created"),
        message: "Agreement.status must be a union vector ScVal",
      },
      {
        name: "unexpected string ScVal",
        status: nativeToScVal("Created", { type: "string" }),
        message: "Agreement.status must be a union vector ScVal",
      },
      {
        name: "unexpected u32 ScVal",
        status: u32(0),
        message: "Agreement.status must be a union vector ScVal",
      },
      {
        name: "empty vector",
        status: xdr.ScVal.scvVec([]),
        message:
          "Agreement.status union vector must contain exactly one element",
      },
      {
        name: "null-backed empty vector",
        status: xdr.ScVal.scvVec(null),
        message:
          "Agreement.status union vector must contain exactly one element",
      },
      {
        name: "multiple symbol elements",
        status: xdr.ScVal.scvVec([symbol("Created"), symbol("Accepted")]),
        message:
          "Agreement.status union vector must contain exactly one element",
      },
      {
        name: "symbol plus payload element",
        status: xdr.ScVal.scvVec([symbol("Created"), u32(1)]),
        message:
          "Agreement.status union vector must contain exactly one element",
      },
      {
        name: "non-symbol u32 element",
        status: xdr.ScVal.scvVec([u32(0)]),
        message: "Agreement.status union variant must be a symbol ScVal",
      },
      {
        name: "non-symbol string element",
        status: xdr.ScVal.scvVec([
          nativeToScVal("Created", { type: "string" }),
        ]),
        message: "Agreement.status union variant must be a symbol ScVal",
      },
      {
        name: "unknown variant",
        status: unionVariant("Open"),
        message: 'Agreement.status has unknown enum variant "Open"',
      },
    ];

    it.each(malformedAgreementStatuses)(
      "rejects malformed AgreementStatus union: $name",
      async ({ status, message }) => {
        const fake = makeFakeServer();
        queueRetval(fake, makeAgreementFields({ status }));
        await expectDecodeError(getAgreement("7", asServer(fake)), message);
        expect(fake.sendTransaction).not.toHaveBeenCalled();
      },
    );

    const malformedMilestoneStatuses: Array<{
      name: string;
      status: xdr.ScVal;
      message: string;
    }> = [
      {
        name: "bare symbol",
        status: symbol("Pending"),
        message: "Milestone[0].status must be a union vector ScVal",
      },
      {
        name: "unexpected string ScVal",
        status: nativeToScVal("Pending", { type: "string" }),
        message: "Milestone[0].status must be a union vector ScVal",
      },
      {
        name: "unexpected u32 ScVal",
        status: u32(0),
        message: "Milestone[0].status must be a union vector ScVal",
      },
      {
        name: "empty vector",
        status: xdr.ScVal.scvVec([]),
        message:
          "Milestone[0].status union vector must contain exactly one element",
      },
      {
        name: "null-backed empty vector",
        status: xdr.ScVal.scvVec(null),
        message:
          "Milestone[0].status union vector must contain exactly one element",
      },
      {
        name: "multiple symbol elements",
        status: xdr.ScVal.scvVec([symbol("Pending"), symbol("Submitted")]),
        message:
          "Milestone[0].status union vector must contain exactly one element",
      },
      {
        name: "symbol plus payload element",
        status: xdr.ScVal.scvVec([symbol("Pending"), u32(1)]),
        message:
          "Milestone[0].status union vector must contain exactly one element",
      },
      {
        name: "non-symbol u32 element",
        status: xdr.ScVal.scvVec([u32(0)]),
        message: "Milestone[0].status union variant must be a symbol ScVal",
      },
      {
        name: "non-symbol string element",
        status: xdr.ScVal.scvVec([
          nativeToScVal("Pending", { type: "string" }),
        ]),
        message: "Milestone[0].status union variant must be a symbol ScVal",
      },
      {
        name: "unknown variant",
        status: unionVariant("Done"),
        message: 'Milestone[0].status has unknown enum variant "Done"',
      },
    ];

    it.each(malformedMilestoneStatuses)(
      "rejects malformed MilestoneStatus union: $name",
      async ({ status, message }) => {
        const fake = makeFakeServer();
        queueRetval(
          fake,
          xdr.ScVal.scvVec([makeMilestoneFields({ status })]),
        );
        await expectDecodeError(getMilestones("7", asServer(fake)), message);
        expect(fake.sendTransaction).not.toHaveBeenCalled();
      },
    );
  });

  describe("getDispute", () => {
    it("decodes a valid dispute and calls get_dispute with id and index", async () => {
      const fake = makeFakeServer();
      queueRetval(fake, makeDisputeFields());

      const result = await getDispute("7", 2, asServer(fake));

      const expected: Dispute = {
        opener: CLIENT,
        reasonHash: "ab".repeat(32),
        openedAt: "1700000500",
        resolved: false,
        clientAmount: "0",
        freelancerAmount: "0",
        resolvedAt: "0",
      };
      expect(result).toEqual({ status: "found", value: expected });
      const invoke = readInvokeOperation(fake);
      expect(invoke.functionName.toString()).toBe("get_dispute");
      expect(invoke.args).toHaveLength(2);
      expect(invoke.args[0].type).toBe("scvU64");
      expect(invoke.args[1].type).toBe("scvU32");
      expect(scValToNative(invoke.args[1])).toBe(2);
      expect(fake.sendTransaction).not.toHaveBeenCalled();
    });

    it("decodes a resolved split dispute", async () => {
      const fake = makeFakeServer();
      queueRetval(
        fake,
        makeDisputeFields({
          resolved: xdr.ScVal.scvBool(true),
          client_amount: i128("400"),
          freelancer_amount: i128("600"),
          resolved_at: u64("1700000600"),
        }),
      );

      const result = await getDispute("7", 0, asServer(fake));

      expect(result).toEqual({
        status: "found",
        value: {
          opener: CLIENT,
          reasonHash: "ab".repeat(32),
          openedAt: "1700000500",
          resolved: true,
          clientAmount: "400",
          freelancerAmount: "600",
          resolvedAt: "1700000600",
        },
      });
    });

    it("returns not_found for contract error 21", async () => {
      const fake = makeFakeServer();
      queueContractError(fake, 21);
      await expect(getDispute("7", 0, asServer(fake))).resolves.toEqual({
        status: "not_found",
        id: "7",
      });
    });

    it("rejects invalid IDs and indexes before any RPC call", async () => {
      const fake = makeFakeServer();
      await expect(getDispute("abc", 0, asServer(fake))).rejects.toBeInstanceOf(InvalidAgreementIdError);
      await expect(getDispute("7", -1, asServer(fake))).rejects.toBeInstanceOf(AgreementReadDecodingError);
      await expect(getDispute("7", 1.5, asServer(fake))).rejects.toBeInstanceOf(AgreementReadDecodingError);
      await expect(getDispute("7", 4_294_967_296, asServer(fake))).rejects.toBeInstanceOf(AgreementReadDecodingError);
      expect(fake.simulateTransaction).not.toHaveBeenCalled();
    });

    it("rejects malformed dispute data", async () => {
      const fake = makeFakeServer();
      queueRetval(fake, makeDisputeFields({ resolved: u32(1) }));
      await expectDecodeError(getDispute("7", 0, asServer(fake)), "resolved must be a bool ScVal");

      const missing = makeFakeServer();
      queueRetval(missing, makeDisputeFields({ opener: undefined }));
      await expectDecodeError(getDispute("7", 0, asServer(missing)), 'missing required field "opener"');
    });
  });

  });

  describe("getAccounting", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", TEST_CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", TEST_RPC_URL);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", TEST_PASSPHRASE);
    vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", TEST_SAC_ID);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function accountingScVal(overrides: Record<string, xdr.ScVal> = {}) {
    return makeStruct({
      total_amount: i128("10000000"),
      total_deposited: i128("4000000"),
      released_total: i128("0"),
      refunded_total: i128("0"),
      escrow_balance: i128("4000000"),
      contract_token_balance: i128("9000000"),
      outstanding_obligations: i128("10000000"),
      ...overrides,
    });
  }

  it("decodes accounting values from get_accounting", async () => {
    const fake = makeFakeServer();
    queueRetval(fake, accountingScVal());

    await expect(getAccounting("7", asServer(fake))).resolves.toEqual({
      status: "found",
      value: {
        totalAmount: "10000000",
        totalDeposited: "4000000",
        releasedTotal: "0",
        refundedTotal: "0",
        escrowBalance: "4000000",
        contractTokenBalance: "9000000",
        outstandingObligations: "10000000",
      },
    });
    const invoke = readInvokeOperation(fake);
    expect(invoke.functionName.toString()).toBe("get_accounting");
    expect(invoke.args).toHaveLength(1);
    expect(invoke.args[0].type).toBe("scvU64");
  });

  it("returns not_found for contract NotFound error code 21", async () => {
    const fake = makeFakeServer();
    queueContractError(fake, 21);
    await expect(getAccounting("7", asServer(fake))).resolves.toEqual({
      status: "not_found",
      id: "7",
    });
  });

  it("rejects a negative accounting amount", async () => {
    const fake = makeFakeServer();
    queueRetval(fake, accountingScVal({ escrow_balance: i128("-1") }));
    await expectDecodeError(
      getAccounting("7", asServer(fake)),
      "Accounting.escrow_balance must be a non-negative i128 amount",
    );
  });
});
