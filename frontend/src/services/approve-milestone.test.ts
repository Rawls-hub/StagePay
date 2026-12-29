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
  ApproveMilestoneValidationError,
  approveMilestone,
  encodeApproveMilestoneArgs,
  isApproveMilestoneEligible,
  validateApproveMilestoneInput,
  type ApprovalAgreement,
  type ApprovalMilestone,
} from "./approve-milestone";

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const PASSPHRASE = "Test SDF Network ; September 2015";

function makeWallet(address = CLIENT, networkPassphrase = PASSPHRASE) {
  return { address, networkPassphrase };
}

function makeAgreement(overrides: Partial<ApprovalAgreement> = {}): ApprovalAgreement {
  return { status: "Active", client: CLIENT, ...overrides };
}

function makeMilestone(overrides: Partial<ApprovalMilestone> = {}): ApprovalMilestone {
  return { status: "Submitted", ...overrides };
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

describe("approve-milestone service", () => {
  describe("eligibility", () => {
    const baseWallet = { isConnected: true, isTestnet: true, address: CLIENT };

    it("allows the client to approve a Submitted milestone on an Active agreement", () => {
      expect(isApproveMilestoneEligible(makeAgreement(), makeMilestone(), baseWallet)).toBe(true);
    });

    it("rejects non-client, wrong network and wrong state", () => {
      expect(isApproveMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, address: FREELANCER })).toBe(false);
      expect(isApproveMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, isTestnet: false })).toBe(false);
      expect(isApproveMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, isConnected: false })).toBe(false);
      expect(isApproveMilestoneEligible(makeAgreement({ status: "Accepted" }), makeMilestone(), baseWallet)).toBe(false);
      for (const status of ["Pending", "RevisionRequested", "Disputed", "Released", "Refunded", "Split"] as const) {
        expect(isApproveMilestoneEligible(makeAgreement(), makeMilestone({ status }), baseWallet)).toBe(false);
      }
    });
  });

  describe("validation", () => {
    it("accepts a valid client approval", () => {
      expect(validateApproveMilestoneInput("7", 0, makeWallet(), makeAgreement(), makeMilestone())).toEqual({ id: "7", index: 0 });
    });

    it("rejects invalid IDs, indexes, wallet and network", () => {
      expect(() => validateApproveMilestoneInput("abc", 0, makeWallet(), makeAgreement(), makeMilestone())).toThrow(ApproveMilestoneValidationError);
      expect(() => validateApproveMilestoneInput("7", -1, makeWallet(), makeAgreement(), makeMilestone())).toThrow(ApproveMilestoneValidationError);
      expect(() => validateApproveMilestoneInput("7", 1.5, makeWallet(), makeAgreement(), makeMilestone())).toThrow(ApproveMilestoneValidationError);
      expect(() => validateApproveMilestoneInput("7", 0, makeWallet("bad"), makeAgreement(), makeMilestone())).toThrow(ApproveMilestoneValidationError);
      expect(() => validateApproveMilestoneInput("7", 0, makeWallet(CLIENT, "Wrong"), makeAgreement(), makeMilestone())).toThrow(ApproveMilestoneValidationError);
    });

    it("rejects non-Active agreements, non-Submitted milestones and non-client wallet", () => {
      expect(() => validateApproveMilestoneInput("7", 0, makeWallet(), makeAgreement({ status: "Completed" }), makeMilestone())).toThrow(ApproveMilestoneValidationError);
      expect(() => validateApproveMilestoneInput("7", 0, makeWallet(), makeAgreement(), makeMilestone({ status: "Pending" }))).toThrow(ApproveMilestoneValidationError);
      expect(() => validateApproveMilestoneInput("7", 0, makeWallet(FREELANCER), makeAgreement(), makeMilestone())).toThrow(ApproveMilestoneValidationError);
    });

    it("rejects when configuration is missing", () => {
      vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", "");
      expect(() => validateApproveMilestoneInput("7", 0, makeWallet(), makeAgreement(), makeMilestone())).toThrow(ApproveMilestoneValidationError);
    });
  });

  describe("encoding", () => {
    it("encodes id as u64 and index as u32", () => {
      const args = encodeApproveMilestoneArgs("42", 3);
      expect(args.map((arg) => scValToNative(arg))).toEqual([BigInt(42), 3]);
      expect(args.map((arg) => arg.type)).toEqual(["scvU64", "scvU32"]);
    });
  });

  describe("service outcomes", () => {
    it("calls submitContractCall with approve_milestone and encoded args", async () => {
      submitContractCallMock.mockResolvedValue({ status: "confirmed", hash: "approve-hash", ledger: 15 });
      const result = await approveMilestone("7", 0, makeWallet(), makeAgreement(), makeMilestone());
      expect(result).toEqual({ status: "confirmed", hash: "approve-hash", ledger: 15 });
      expect(submitContractCallMock).toHaveBeenCalledTimes(1);
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("approve_milestone");
      expect(call.wallet).toEqual({ address: CLIENT, networkPassphrase: PASSPHRASE });
      expect(call.args.map((arg: { type: string }) => arg.type)).toEqual(["scvU64", "scvU32"]);
    });

    it("returns failed and pending results unchanged", async () => {
      submitContractCallMock.mockResolvedValueOnce({ status: "failed", hash: "failed-hash", ledger: 5, resultCode: "tx_failed", message: "failed" });
      expect((await approveMilestone("7", 0, makeWallet(), makeAgreement(), makeMilestone())).status).toBe("failed");
      submitContractCallMock.mockResolvedValueOnce({ status: "pending", hash: "pending-hash", message: "pending" });
      expect((await approveMilestone("7", 0, makeWallet(), makeAgreement(), makeMilestone())).status).toBe("pending");
    });

    it("propagates rejection and simulation errors", async () => {
      submitContractCallMock.mockRejectedValueOnce(new ContractTransactionError("user_rejected", "rejected"));
      await expect(approveMilestone("7", 0, makeWallet(), makeAgreement(), makeMilestone())).rejects.toMatchObject({ kind: "user_rejected" });
      submitContractCallMock.mockRejectedValueOnce(new ContractTransactionError("simulation", "sim", { hash: "sim-hash" }));
      await expect(approveMilestone("7", 0, makeWallet(), makeAgreement(), makeMilestone())).rejects.toMatchObject({ kind: "simulation", hash: "sim-hash" });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(approveMilestone("7", 0, makeWallet(FREELANCER), makeAgreement(), makeMilestone())).rejects.toBeInstanceOf(ApproveMilestoneValidationError);
      expect(submitContractCallMock).not.toHaveBeenCalled();
    });

    it("passes options through", async () => {
      submitContractCallMock.mockResolvedValue({ status: "confirmed", hash: "h", ledger: 1 });
      const server = {} as never;
      const signTransaction = vi.fn() as never;
      const now = () => 10;
      const sleep = vi.fn().mockResolvedValue(undefined);
      await approveMilestone("7", 0, makeWallet(), makeAgreement(), makeMilestone(), { server, signTransaction, pollTimeoutMs: 10, pollIntervalMs: 2, now, sleep });
      expect(submitContractCallMock.mock.calls[0][0]).toMatchObject({ server, signTransaction, pollTimeoutMs: 10, pollIntervalMs: 2, now, sleep });
    });
  });
});
