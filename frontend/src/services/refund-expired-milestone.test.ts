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
  RefundExpiredMilestoneValidationError,
  encodeRefundExpiredMilestoneArgs,
  isRefundExpiredMilestoneEligible,
  refundExpiredMilestone,
  validateRefundExpiredMilestoneInput,
  type RefundExpiredAgreement,
  type RefundExpiredMilestoneInfo,
} from "./refund-expired-milestone";

const ANY = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const PASSPHRASE = "Test SDF Network ; September 2015";
const DEADLINE = 5000;
const NOW = DEADLINE + 1;

function makeWallet(address = ANY, networkPassphrase = PASSPHRASE) {
  return { address, networkPassphrase };
}

function makeAgreement(overrides: Partial<RefundExpiredAgreement> = {}): RefundExpiredAgreement {
  return { status: "Active", ...overrides };
}

function makeMilestone(overrides: Partial<RefundExpiredMilestoneInfo> = {}): RefundExpiredMilestoneInfo {
  return { status: "Pending", deadline: String(DEADLINE), ...overrides };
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

describe("refund-expired-milestone service", () => {
  describe("eligibility", () => {
    const baseWallet = { isConnected: true, isTestnet: true, address: ANY };

    it("allows any connected Testnet wallet strictly after the deadline for Pending and RevisionRequested milestones", () => {
      expect(isRefundExpiredMilestoneEligible(makeAgreement(), makeMilestone(), baseWallet, NOW)).toBe(true);
      expect(isRefundExpiredMilestoneEligible(makeAgreement(), makeMilestone({ status: "RevisionRequested" }), baseWallet, NOW)).toBe(true);
      expect(isRefundExpiredMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" }, NOW)).toBe(true);
      expect(isRefundExpiredMilestoneEligible(makeAgreement(), makeMilestone(), baseWallet, DEADLINE)).toBe(false);
      expect(isRefundExpiredMilestoneEligible(makeAgreement(), makeMilestone(), baseWallet, DEADLINE - 1)).toBe(false);
    });

    it("rejects wrong state, wrong network and disconnected wallet", () => {
      expect(isRefundExpiredMilestoneEligible(makeAgreement({ status: "Completed" }), makeMilestone(), baseWallet, NOW)).toBe(false);
      for (const status of ["Submitted", "Disputed", "Released", "Refunded", "Split"] as const) {
        expect(isRefundExpiredMilestoneEligible(makeAgreement(), makeMilestone({ status }), baseWallet, NOW)).toBe(false);
      }
      expect(isRefundExpiredMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, isTestnet: false }, NOW)).toBe(false);
      expect(isRefundExpiredMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, isConnected: false }, NOW)).toBe(false);
    });
  });

  describe("validation", () => {
    it("accepts a valid refund", () => {
      expect(validateRefundExpiredMilestoneInput("7", 0, makeWallet(), makeAgreement(), makeMilestone(), NOW)).toEqual({ id: "7", index: 0 });
    });

    it("rejects invalid input, wrong network and wrong timing or state", () => {
      expect(() => validateRefundExpiredMilestoneInput("abc", 0, makeWallet(), makeAgreement(), makeMilestone(), NOW)).toThrow(RefundExpiredMilestoneValidationError);
      expect(() => validateRefundExpiredMilestoneInput("7", -1, makeWallet(), makeAgreement(), makeMilestone(), NOW)).toThrow(RefundExpiredMilestoneValidationError);
      expect(() => validateRefundExpiredMilestoneInput("7", 0, makeWallet("bad"), makeAgreement(), makeMilestone(), NOW)).toThrow(RefundExpiredMilestoneValidationError);
      expect(() => validateRefundExpiredMilestoneInput("7", 0, makeWallet(ANY, "Wrong"), makeAgreement(), makeMilestone(), NOW)).toThrow(RefundExpiredMilestoneValidationError);
      expect(() => validateRefundExpiredMilestoneInput("7", 0, makeWallet(), makeAgreement({ status: "Cancelled" }), makeMilestone(), NOW)).toThrow(RefundExpiredMilestoneValidationError);
      expect(() => validateRefundExpiredMilestoneInput("7", 0, makeWallet(), makeAgreement(), makeMilestone({ status: "Submitted" }), NOW)).toThrow(RefundExpiredMilestoneValidationError);
      expect(() => validateRefundExpiredMilestoneInput("7", 0, makeWallet(), makeAgreement(), makeMilestone(), DEADLINE)).toThrow(RefundExpiredMilestoneValidationError);
    });

    it("rejects missing configuration", () => {
      vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", "");
      expect(() => validateRefundExpiredMilestoneInput("7", 0, makeWallet(), makeAgreement(), makeMilestone(), NOW)).toThrow(RefundExpiredMilestoneValidationError);
    });
  });

  describe("encoding", () => {
    it("encodes id as u64 and index as u32", () => {
      const args = encodeRefundExpiredMilestoneArgs("42", 3);
      expect(args.map((arg) => scValToNative(arg))).toEqual([BigInt(42), 3]);
      expect(args.map((arg) => arg.type)).toEqual(["scvU64", "scvU32"]);
    });
  });

  describe("service outcomes", () => {
    const liveMilestone = makeMilestone({ deadline: String(Math.floor(Date.now() / 1000) - 10) });

    it("calls submitContractCall with refund_expired_milestone and encoded args", async () => {
      submitContractCallMock.mockResolvedValue({ status: "confirmed", hash: "refund-hash", ledger: 17 });
      const result = await refundExpiredMilestone("7", 0, makeWallet(), makeAgreement(), liveMilestone);
      expect(result).toEqual({ status: "confirmed", hash: "refund-hash", ledger: 17 });
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("refund_expired_milestone");
      expect(call.wallet).toEqual({ address: ANY, networkPassphrase: PASSPHRASE });
      expect(call.args.map((arg: { type: string }) => arg.type)).toEqual(["scvU64", "scvU32"]);
    });

    it("returns failed and pending results unchanged", async () => {
      submitContractCallMock.mockResolvedValueOnce({ status: "failed", hash: "failed-hash", ledger: 5, resultCode: "tx_failed", message: "failed" });
      expect((await refundExpiredMilestone("7", 0, makeWallet(), makeAgreement(), liveMilestone)).status).toBe("failed");
      submitContractCallMock.mockResolvedValueOnce({ status: "pending", hash: "pending-hash", message: "pending" });
      expect((await refundExpiredMilestone("7", 0, makeWallet(), makeAgreement(), liveMilestone)).status).toBe("pending");
    });

    it("propagates rejection and simulation errors", async () => {
      submitContractCallMock.mockRejectedValueOnce(new ContractTransactionError("user_rejected", "rejected"));
      await expect(refundExpiredMilestone("7", 0, makeWallet(), makeAgreement(), liveMilestone)).rejects.toMatchObject({ kind: "user_rejected" });
      submitContractCallMock.mockRejectedValueOnce(new ContractTransactionError("simulation", "sim", { hash: "sim-hash" }));
      await expect(refundExpiredMilestone("7", 0, makeWallet(), makeAgreement(), liveMilestone)).rejects.toMatchObject({ kind: "simulation", hash: "sim-hash" });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(refundExpiredMilestone("7", 0, makeWallet(ANY, "Wrong"), makeAgreement(), liveMilestone)).rejects.toBeInstanceOf(RefundExpiredMilestoneValidationError);
      expect(submitContractCallMock).not.toHaveBeenCalled();
    });

    it("passes options through", async () => {
      submitContractCallMock.mockResolvedValue({ status: "confirmed", hash: "h", ledger: 1 });
      const server = {} as never;
      const signTransaction = vi.fn() as never;
      const now = () => 10;
      const sleep = vi.fn().mockResolvedValue(undefined);
      await refundExpiredMilestone("7", 0, makeWallet(), makeAgreement(), liveMilestone, { server, signTransaction, pollTimeoutMs: 10, pollIntervalMs: 2, now, sleep });
      expect(submitContractCallMock.mock.calls[0][0]).toMatchObject({ server, signTransaction, pollTimeoutMs: 10, pollIntervalMs: 2, now, sleep });
    });
  });
});
