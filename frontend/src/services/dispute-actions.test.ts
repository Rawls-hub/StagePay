// @vitest-environment node

import { scValToNative } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { submitContractCallMock } = vi.hoisted(() => ({
  submitContractCallMock: vi.fn(),
}));

vi.mock("./transactions", () => ({
  submitContractCall: submitContractCallMock,
  ContractTransactionError: class ContractTransactionError extends Error {
    readonly kind: string;
    readonly hash?: string;
    constructor(kind: string, message: string, options: { hash?: string } = {}) {
      super(message);
      this.name = "ContractTransactionError";
      this.kind = kind;
      this.hash = options.hash;
    }
  },
}));

import { ContractTransactionError } from "./transactions";
import {
  DisputeActionValidationError,
  encodeDisputeOutcome,
  encodeOpenDisputeArgs,
  encodeResolveDisputeArgs,
  isOpenDisputeEligible,
  isResolveDisputeEligible,
  openDispute,
  resolveDispute,
  validateDisputeOutcome,
  validateOpenDisputeInput,
  validateResolveDisputeInput,
  type OpenDisputeAgreement,
  type OpenDisputeMilestone,
  type ResolveDisputeAgreement,
  type ResolveDisputeMilestone,
} from "./dispute-actions";

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const RESOLVER = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
const PASSPHRASE = "Test SDF Network ; September 2015";
const HASH = "ab".repeat(32);
const SUBMITTED_AT = 5000;
const NOW = SUBMITTED_AT + 100;

function makeWallet(address = CLIENT, networkPassphrase = PASSPHRASE) {
  return { address, networkPassphrase };
}

function makeOpenAgreement(overrides: Partial<OpenDisputeAgreement> = {}): OpenDisputeAgreement {
  return { status: "Active", client: CLIENT, freelancer: FREELANCER, ...overrides };
}

function makeOpenMilestone(overrides: Partial<OpenDisputeMilestone> = {}): OpenDisputeMilestone {
  return { status: "Submitted", submittedAt: String(SUBMITTED_AT), ...overrides };
}

function makeResolveAgreement(overrides: Partial<ResolveDisputeAgreement> = {}): ResolveDisputeAgreement {
  return { status: "Active", resolver: RESOLVER, ...overrides };
}

function makeResolveMilestone(overrides: Partial<ResolveDisputeMilestone> = {}): ResolveDisputeMilestone {
  return { status: "Disputed", amount: "1000", ...overrides };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB");
  vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", "https://soroban-testnet.stellar.org");
  vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", PASSPHRASE);
  vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
  submitContractCallMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("dispute-actions service", () => {
  describe("eligibility", () => {
    const baseWallet = { isConnected: true, isTestnet: true, address: CLIENT };

    it("allows either party to open a dispute before the review deadline", () => {
      expect(isOpenDisputeEligible(makeOpenAgreement(), makeOpenMilestone(), baseWallet, NOW)).toBe(true);
      expect(isOpenDisputeEligible(makeOpenAgreement(), makeOpenMilestone(), { ...baseWallet, address: FREELANCER }, NOW)).toBe(true);
      expect(isOpenDisputeEligible(makeOpenAgreement(), makeOpenMilestone({ submittedAt: String(NOW - 259200) }), baseWallet, NOW)).toBe(false);
      expect(isOpenDisputeEligible(makeOpenAgreement(), makeOpenMilestone({ submittedAt: String(NOW - 259199) }), baseWallet, NOW)).toBe(true);
    });

    it("rejects wrong role, wrong network and wrong state", () => {
      expect(isOpenDisputeEligible(makeOpenAgreement(), makeOpenMilestone(), { ...baseWallet, address: RESOLVER }, NOW)).toBe(false);
      expect(isOpenDisputeEligible(makeOpenAgreement(), makeOpenMilestone(), { ...baseWallet, isTestnet: false }, NOW)).toBe(false);
      expect(isOpenDisputeEligible(makeOpenAgreement({ status: "Completed" }), makeOpenMilestone(), baseWallet, NOW)).toBe(false);
      for (const status of ["Pending", "RevisionRequested", "Disputed", "Released", "Refunded", "Split"] as const) {
        expect(isOpenDisputeEligible(makeOpenAgreement(), makeOpenMilestone({ status }), baseWallet, NOW)).toBe(false);
      }
    });

    it("allows only the resolver to resolve a Disputed milestone", () => {
      const resolverWallet = { isConnected: true, isTestnet: true, address: RESOLVER };
      expect(isResolveDisputeEligible(makeResolveAgreement(), makeResolveMilestone(), resolverWallet)).toBe(true);
      expect(isResolveDisputeEligible(makeResolveAgreement(), makeResolveMilestone(), { ...resolverWallet, address: CLIENT })).toBe(false);
      expect(isResolveDisputeEligible(makeResolveAgreement(), makeResolveMilestone(), { ...resolverWallet, isTestnet: false })).toBe(false);
      expect(isResolveDisputeEligible(makeResolveAgreement({ status: "Completed" }), makeResolveMilestone(), resolverWallet)).toBe(false);
      expect(isResolveDisputeEligible(makeResolveAgreement(), makeResolveMilestone({ status: "Submitted" }), resolverWallet)).toBe(false);
    });
  });

  describe("validation", () => {
    it("accepts a valid open dispute", () => {
      expect(validateOpenDisputeInput("7", 0, HASH, makeWallet(), makeOpenAgreement(), makeOpenMilestone(), NOW)).toEqual({
        id: "7",
        index: 0,
        actor: CLIENT,
        reasonHash: HASH,
      });
    });

    it("rejects invalid open dispute input and state", () => {
      expect(() => validateOpenDisputeInput("abc", 0, HASH, makeWallet(), makeOpenAgreement(), makeOpenMilestone(), NOW)).toThrow(DisputeActionValidationError);
      expect(() => validateOpenDisputeInput("7", -1, HASH, makeWallet(), makeOpenAgreement(), makeOpenMilestone(), NOW)).toThrow(DisputeActionValidationError);
      expect(() => validateOpenDisputeInput("7", 0, "bad", makeWallet(), makeOpenAgreement(), makeOpenMilestone(), NOW)).toThrow("Reason hash");
      expect(() => validateOpenDisputeInput("7", 0, HASH, makeWallet(CLIENT, "Wrong"), makeOpenAgreement(), makeOpenMilestone(), NOW)).toThrow(DisputeActionValidationError);
      expect(() => validateOpenDisputeInput("7", 0, HASH, makeWallet(RESOLVER), makeOpenAgreement(), makeOpenMilestone(), NOW)).toThrow("client or the freelancer");
      expect(() => validateOpenDisputeInput("7", 0, HASH, makeWallet(), makeOpenAgreement({ status: "Accepted" }), makeOpenMilestone(), NOW)).toThrow("Active");
      expect(() => validateOpenDisputeInput("7", 0, HASH, makeWallet(), makeOpenAgreement(), makeOpenMilestone({ status: "Pending" }), NOW)).toThrow("Submitted");
      expect(() => validateOpenDisputeInput("7", 0, HASH, makeWallet(), makeOpenAgreement(), makeOpenMilestone({ submittedAt: String(NOW - 259200) }), NOW)).toThrow("review period");
    });

    it("validates resolver input and all outcome forms", () => {
      expect(validateResolveDisputeInput("7", 0, { kind: "Release" }, makeWallet(RESOLVER), makeResolveAgreement(), makeResolveMilestone())).toEqual({
        id: "7",
        index: 0,
        outcome: { kind: "Release" },
      });
      expect(validateDisputeOutcome({ kind: "Refund" }, "1000")).toEqual({ kind: "Refund" });
      expect(validateDisputeOutcome({ kind: "Split", clientAmount: "400", freelancerAmount: "600" }, "1000")).toEqual({
        kind: "Split",
        clientAmount: "400",
        freelancerAmount: "600",
      });
      expect(() => validateDisputeOutcome({ kind: "Split", clientAmount: "400", freelancerAmount: "500" }, "1000")).toThrow("add up");
      expect(() => validateDisputeOutcome({ kind: "Split", clientAmount: "-1", freelancerAmount: "1001" }, "1000")).toThrow("non-negative");
      expect(() => validateDisputeOutcome({ kind: "Split", clientAmount: "abc", freelancerAmount: "1000" }, "1000")).toThrow("non-negative stroop");
    });

    it("rejects wrong resolver, wrong state and wrong network", () => {
      expect(() => validateResolveDisputeInput("7", 0, { kind: "Release" }, makeWallet(CLIENT), makeResolveAgreement(), makeResolveMilestone())).toThrow("stored resolver");
      expect(() => validateResolveDisputeInput("7", 0, { kind: "Release" }, makeWallet(RESOLVER, "Wrong"), makeResolveAgreement(), makeResolveMilestone())).toThrow(DisputeActionValidationError);
      expect(() => validateResolveDisputeInput("7", 0, { kind: "Release" }, makeWallet(RESOLVER), makeResolveAgreement({ status: "Completed" }), makeResolveMilestone())).toThrow("Active");
      expect(() => validateResolveDisputeInput("7", 0, { kind: "Release" }, makeWallet(RESOLVER), makeResolveAgreement(), makeResolveMilestone({ status: "Submitted" }))).toThrow("no open dispute");
      expect(() => validateResolveDisputeInput("abc", 0, { kind: "Release" }, makeWallet(RESOLVER), makeResolveAgreement(), makeResolveMilestone())).toThrow(DisputeActionValidationError);
    });
  });

  describe("encoding", () => {
    it("encodes open_dispute args with actor, id, index and bytes32 reason", () => {
      const args = encodeOpenDisputeArgs("42", CLIENT, 3, HASH);
      expect(args.map((arg) => arg.type)).toEqual(["scvAddress", "scvU64", "scvU32", "scvBytes"]);
      expect(scValToNative(args[0])).toBe(CLIENT);
      expect(scValToNative(args[1])).toBe(BigInt(42));
      expect(scValToNative(args[2])).toBe(3);
      expect(scValToNative(args[3])).toBeInstanceOf(Uint8Array);
      expect(scValToNative(args[3])).toHaveLength(32);
    });

    it("encodes dispute outcomes as union vectors", () => {
      const release = encodeDisputeOutcome({ kind: "Release" });
      expect(release.type).toBe("scvVec");
      expect(scValToNative(release)).toEqual(["Release"]);

      const refund = encodeDisputeOutcome({ kind: "Refund" });
      expect(scValToNative(refund)).toEqual(["Refund"]);

      const split = encodeDisputeOutcome({ kind: "Split", clientAmount: "400", freelancerAmount: "600" });
      expect(scValToNative(split)).toEqual(["Split", BigInt(400), BigInt(600)]);

      const resolveArgs = encodeResolveDisputeArgs("42", 3, { kind: "Release" });
      expect(resolveArgs.map((arg) => arg.type)).toEqual(["scvU64", "scvU32", "scvVec"]);
      expect(scValToNative(resolveArgs[2])).toEqual(["Release"]);
    });
  });

  describe("service outcomes", () => {
    const liveMilestone = makeOpenMilestone({
      submittedAt: String(Math.floor(Date.now() / 1000)),
    });

    it("calls submitContractCall with open_dispute and encoded args", async () => {
      submitContractCallMock.mockResolvedValue({ status: "confirmed", hash: "dispute-hash", ledger: 30 });
      const result = await openDispute("7", 0, HASH, makeWallet(), makeOpenAgreement(), liveMilestone);
      expect(result).toEqual({ status: "confirmed", hash: "dispute-hash", ledger: 30 });
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("open_dispute");
      expect(call.args.map((arg: { type: string }) => arg.type)).toEqual(["scvAddress", "scvU64", "scvU32", "scvBytes"]);
    });

    it("calls submitContractCall with resolve_dispute and encoded outcome", async () => {
      submitContractCallMock.mockResolvedValue({ status: "confirmed", hash: "resolve-hash", ledger: 31 });
      const outcome = { kind: "Split", clientAmount: "400", freelancerAmount: "600" } as const;
      const result = await resolveDispute("7", 0, outcome, makeWallet(RESOLVER), makeResolveAgreement(), makeResolveMilestone());
      expect(result).toEqual({ status: "confirmed", hash: "resolve-hash", ledger: 31 });
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("resolve_dispute");
      expect(call.wallet).toEqual({ address: RESOLVER, networkPassphrase: PASSPHRASE });
      expect(call.args.map((arg: { type: string }) => arg.type)).toEqual(["scvU64", "scvU32", "scvVec"]);
      expect(scValToNative(call.args[2])).toEqual(["Split", BigInt(400), BigInt(600)]);
    });

    it("returns failed and pending results unchanged", async () => {
      submitContractCallMock.mockResolvedValueOnce({ status: "failed", hash: "failed-hash", ledger: 5, resultCode: "tx_failed", message: "failed" });
      expect((await openDispute("7", 0, HASH, makeWallet(), makeOpenAgreement(), liveMilestone)).status).toBe("failed");
      submitContractCallMock.mockResolvedValueOnce({ status: "pending", hash: "pending-hash", message: "pending" });
      expect((await resolveDispute("7", 0, { kind: "Release" }, makeWallet(RESOLVER), makeResolveAgreement(), makeResolveMilestone())).status).toBe("pending");
    });

    it("propagates rejection and simulation errors", async () => {
      submitContractCallMock.mockRejectedValueOnce(new ContractTransactionError("user_rejected", "rejected"));
      await expect(openDispute("7", 0, HASH, makeWallet(), makeOpenAgreement(), liveMilestone)).rejects.toMatchObject({ kind: "user_rejected" });
      submitContractCallMock.mockRejectedValueOnce(new ContractTransactionError("simulation", "sim", { hash: "sim-hash" }));
      await expect(resolveDispute("7", 0, { kind: "Release" }, makeWallet(RESOLVER), makeResolveAgreement(), makeResolveMilestone())).rejects.toMatchObject({ kind: "simulation", hash: "sim-hash" });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(openDispute("7", 0, "bad", makeWallet(), makeOpenAgreement(), liveMilestone)).rejects.toBeInstanceOf(DisputeActionValidationError);
      await expect(resolveDispute("7", 0, { kind: "Release" }, makeWallet(CLIENT), makeResolveAgreement(), makeResolveMilestone())).rejects.toBeInstanceOf(DisputeActionValidationError);
      expect(submitContractCallMock).not.toHaveBeenCalled();
    });

    it("passes options through", async () => {
      submitContractCallMock.mockResolvedValue({ status: "confirmed", hash: "h", ledger: 1 });
      const server = {} as never;
      const signTransaction = vi.fn() as never;
      const now = () => 10;
      const sleep = vi.fn().mockResolvedValue(undefined);
      await resolveDispute("7", 0, { kind: "Release" }, makeWallet(RESOLVER), makeResolveAgreement(), makeResolveMilestone(), { server, signTransaction, pollTimeoutMs: 10, pollIntervalMs: 2, now, sleep });
      expect(submitContractCallMock.mock.calls[0][0]).toMatchObject({ server, signTransaction, pollTimeoutMs: 10, pollIntervalMs: 2, now, sleep });
    });
  });
});
