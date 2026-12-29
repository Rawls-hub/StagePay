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
  CancelAgreementValidationError,
  encodeCancelActionArgs,
  getCancelAction,
  isCancelActionEligible,
  runCancelAction,
  validateCancelActionInput,
  type CancelAgreementInfo,
  type CancelMilestoneInfo,
} from "./cancel-agreement";

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const RESOLVER = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
const PASSPHRASE = "Test SDF Network ; September 2015";

function makeWallet(address = CLIENT, networkPassphrase = PASSPHRASE) {
  return { address, networkPassphrase };
}

function makeAgreement(overrides: Partial<CancelAgreementInfo> = {}): CancelAgreementInfo {
  return {
    status: "Active",
    client: CLIENT,
    freelancer: FREELANCER,
    cancelRequester: null,
    openDisputes: 0,
    ...overrides,
  };
}

function makeMilestones(...statuses: CancelMilestoneInfo["status"][]): CancelMilestoneInfo[] {
  return statuses.map((status) => ({ status }));
}

const baseWallet = { isConnected: true, isTestnet: true, address: CLIENT };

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

describe("cancel-agreement service", () => {
  describe("action selection", () => {
    it("allows direct cancellation for either party in Created or Accepted", () => {
      for (const status of ["Created", "Accepted"] as const) {
        expect(getCancelAction(makeAgreement({ status }), makeMilestones(), baseWallet)).toBe("cancel");
        expect(getCancelAction(makeAgreement({ status }), makeMilestones(), { ...baseWallet, address: FREELANCER })).toBe("cancel");
      }
    });

    it("allows request in Active for either party when all milestones are Pending and no dispute is open", () => {
      expect(getCancelAction(makeAgreement(), makeMilestones("Pending", "Pending"), baseWallet)).toBe("request");
      expect(getCancelAction(makeAgreement(), makeMilestones("Pending"), { ...baseWallet, address: FREELANCER })).toBe("request");
      expect(getCancelAction(makeAgreement({ openDisputes: 1 }), makeMilestones("Pending"), baseWallet)).toBeNull();
      expect(getCancelAction(makeAgreement(), makeMilestones("Pending", "Submitted"), baseWallet)).toBeNull();
      expect(getCancelAction(makeAgreement(), [], baseWallet)).toBe("request");
    });

    it("allows the requester to withdraw and the other party to approve", () => {
      expect(getCancelAction(makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending"), baseWallet)).toBe("withdraw");
      expect(getCancelAction(makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending"), { ...baseWallet, address: FREELANCER })).toBe("approve");
      expect(getCancelAction(makeAgreement({ cancelRequester: FREELANCER }), makeMilestones("Pending"), baseWallet)).toBe("approve");
      expect(getCancelAction(makeAgreement({ cancelRequester: CLIENT, openDisputes: 1 }), makeMilestones("Pending"), { ...baseWallet, address: FREELANCER })).toBeNull();
      expect(getCancelAction(makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending", "Released"), { ...baseWallet, address: FREELANCER })).toBeNull();
      expect(getCancelAction(makeAgreement({ cancelRequester: CLIENT, status: "Cancelled" }), makeMilestones("Pending"), baseWallet)).toBeNull();
    });

    it("rejects non-parties, resolvers and wallets that are not ready", () => {
      expect(getCancelAction(makeAgreement(), makeMilestones("Pending"), { ...baseWallet, address: RESOLVER })).toBeNull();
      expect(getCancelAction(makeAgreement(), makeMilestones("Pending"), { ...baseWallet, isTestnet: false })).toBeNull();
      expect(getCancelAction(makeAgreement(), makeMilestones("Pending"), { ...baseWallet, isConnected: false })).toBeNull();
      expect(isCancelActionEligible("request", makeAgreement(), makeMilestones("Pending"), baseWallet)).toBe(true);
      expect(isCancelActionEligible("cancel", makeAgreement(), makeMilestones("Pending"), baseWallet)).toBe(false);
    });
  });

  describe("validation", () => {
    it("accepts each valid action and returns the party as actor", () => {
      expect(validateCancelActionInput("cancel", "7", makeWallet(), makeAgreement({ status: "Accepted" }), [])).toEqual({ action: "cancel", id: "7", actor: CLIENT });
      expect(validateCancelActionInput("request", "7", makeWallet(), makeAgreement(), makeMilestones("Pending"))).toEqual({ action: "request", id: "7", actor: CLIENT });
      expect(validateCancelActionInput("withdraw", "7", makeWallet(), makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending"))).toEqual({ action: "withdraw", id: "7", actor: CLIENT });
      expect(validateCancelActionInput("approve", "7", makeWallet(FREELANCER), makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending"))).toEqual({ action: "approve", id: "7", actor: FREELANCER });
    });

    it("rejects invalid input, wrong network and non-party wallet", () => {
      expect(() => validateCancelActionInput("request", "abc", makeWallet(), makeAgreement(), makeMilestones("Pending"))).toThrow(CancelAgreementValidationError);
      expect(() => validateCancelActionInput("request", "7", makeWallet("bad"), makeAgreement(), makeMilestones("Pending"))).toThrow(CancelAgreementValidationError);
      expect(() => validateCancelActionInput("request", "7", makeWallet(CLIENT, "Wrong"), makeAgreement(), makeMilestones("Pending"))).toThrow(CancelAgreementValidationError);
      expect(() => validateCancelActionInput("request", "7", makeWallet(RESOLVER), makeAgreement(), makeMilestones("Pending"))).toThrow(CancelAgreementValidationError);
    });

    it("rejects wrong states for each action", () => {
      expect(() => validateCancelActionInput("cancel", "7", makeWallet(), makeAgreement({ status: "Active" }), [])).toThrow("Created or Accepted");
      expect(() => validateCancelActionInput("request", "7", makeWallet(), makeAgreement({ status: "Accepted" }), [])).toThrow("Active");
      expect(() => validateCancelActionInput("request", "7", makeWallet(), makeAgreement({ cancelRequester: FREELANCER }), makeMilestones("Pending"))).toThrow("already pending");
      expect(() => validateCancelActionInput("request", "7", makeWallet(), makeAgreement({ openDisputes: 1 }), makeMilestones("Pending"))).toThrow("dispute");
      expect(() => validateCancelActionInput("request", "7", makeWallet(), makeAgreement(), makeMilestones("Pending", "Submitted"))).toThrow("All milestones must be Pending");
      expect(() => validateCancelActionInput("withdraw", "7", makeWallet(FREELANCER), makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending"))).toThrow("Only the wallet that requested");
      expect(() => validateCancelActionInput("approve", "7", makeWallet(CLIENT), makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending"))).toThrow("requester cannot approve");
      expect(() => validateCancelActionInput("approve", "7", makeWallet(FREELANCER), makeAgreement({ cancelRequester: null }), makeMilestones("Pending"))).toThrow("no cancellation request");
      expect(() => validateCancelActionInput("approve", "7", makeWallet(FREELANCER), makeAgreement({ cancelRequester: CLIENT, openDisputes: 1 }), makeMilestones("Pending"))).toThrow("dispute");
      expect(() => validateCancelActionInput("approve", "7", makeWallet(FREELANCER), makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending", "Submitted"))).toThrow("All milestones must be Pending");
    });

    it("rejects missing configuration", () => {
      vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", "");
      expect(() => validateCancelActionInput("request", "7", makeWallet(), makeAgreement(), makeMilestones("Pending"))).toThrow(CancelAgreementValidationError);
    });
  });

  describe("encoding", () => {
    it("encodes actor as Address and id as u64", () => {
      const args = encodeCancelActionArgs("42", CLIENT);
      expect(args).toHaveLength(2);
      expect(args[0].type).toBe("scvAddress");
      expect(args[1].type).toBe("scvU64");
      expect(scValToNative(args[0])).toBe(CLIENT);
      expect(scValToNative(args[1])).toBe(BigInt(42));
    });
  });

  describe("service outcomes", () => {
    it("maps each action to its contract function with actor and id args", async () => {
      const cases = [
        ["cancel", "cancel_agreement", makeAgreement({ status: "Created" }), makeMilestones(), CLIENT],
        ["request", "request_cancel", makeAgreement(), makeMilestones("Pending"), CLIENT],
        ["withdraw", "withdraw_cancel", makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending"), CLIENT],
        ["approve", "approve_cancel", makeAgreement({ cancelRequester: CLIENT }), makeMilestones("Pending"), FREELANCER],
      ] as const;

      for (const [action, functionName, agreement, milestones, address] of cases) {
        submitContractCallMock.mockResolvedValueOnce({ status: "confirmed", hash: `${action}-hash`, ledger: 20 });
        const result = await runCancelAction(action, "7", makeWallet(address), agreement, milestones);
        expect(result.status).toBe("confirmed");
        const call = submitContractCallMock.mock.calls.at(-1)?.[0];
        expect(call.functionName).toBe(functionName);
        expect(call.wallet).toEqual({ address, networkPassphrase: PASSPHRASE });
        expect(call.args.map((arg: { type: string }) => arg.type)).toEqual(["scvAddress", "scvU64"]);
        expect(scValToNative(call.args[0])).toBe(address);
        expect(scValToNative(call.args[1])).toBe(BigInt(7));
      }
      expect(submitContractCallMock).toHaveBeenCalledTimes(4);
    });

    it("returns failed and pending results unchanged", async () => {
      submitContractCallMock.mockResolvedValueOnce({ status: "failed", hash: "failed-hash", ledger: 5, resultCode: "tx_failed", message: "failed" });
      expect((await runCancelAction("request", "7", makeWallet(), makeAgreement(), makeMilestones("Pending"))).status).toBe("failed");
      submitContractCallMock.mockResolvedValueOnce({ status: "pending", hash: "pending-hash", message: "pending" });
      expect((await runCancelAction("request", "7", makeWallet(), makeAgreement(), makeMilestones("Pending"))).status).toBe("pending");
    });

    it("propagates rejection and simulation errors", async () => {
      submitContractCallMock.mockRejectedValueOnce(new ContractTransactionError("user_rejected", "rejected"));
      await expect(runCancelAction("request", "7", makeWallet(), makeAgreement(), makeMilestones("Pending"))).rejects.toMatchObject({ kind: "user_rejected" });
      submitContractCallMock.mockRejectedValueOnce(new ContractTransactionError("simulation", "sim", { hash: "sim-hash" }));
      await expect(runCancelAction("request", "7", makeWallet(), makeAgreement(), makeMilestones("Pending"))).rejects.toMatchObject({ kind: "simulation", hash: "sim-hash" });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(runCancelAction("cancel", "7", makeWallet(), makeAgreement({ status: "Active" }), [])).rejects.toBeInstanceOf(CancelAgreementValidationError);
      expect(submitContractCallMock).not.toHaveBeenCalled();
    });

    it("passes options through", async () => {
      submitContractCallMock.mockResolvedValue({ status: "confirmed", hash: "h", ledger: 1 });
      const server = {} as never;
      const signTransaction = vi.fn() as never;
      const now = () => 10;
      const sleep = vi.fn().mockResolvedValue(undefined);
      await runCancelAction("request", "7", makeWallet(), makeAgreement(), makeMilestones("Pending"), { server, signTransaction, pollTimeoutMs: 10, pollIntervalMs: 2, now, sleep });
      expect(submitContractCallMock.mock.calls[0][0]).toMatchObject({ server, signTransaction, pollTimeoutMs: 10, pollIntervalMs: 2, now, sleep });
    });
  });
});
