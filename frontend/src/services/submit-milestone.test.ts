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
    constructor(
      kind: string,
      message: string,
      options: { hash?: string } = {},
    ) {
      super(message);
      this.name = "ContractTransactionError";
      this.kind = kind;
      this.hash = options.hash;
    }
  },
}));

import { ContractTransactionError } from "./transactions";
import {
  SubmitMilestoneValidationError,
  encodeSubmitMilestoneArgs,
  isSubmitMilestoneEligible,
  submitMilestone,
  validateSubmitMilestoneInput,
  type MilestoneActionAgreement,
  type SubmissionMilestone,
} from "./submit-milestone";

const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const PASSPHRASE = "Test SDF Network ; September 2015";
const HASH = "ab".repeat(32);
const NOW = 1500;
const FUTURE_DEADLINE = String(Math.floor(Date.now() / 1000) + 3600);

function makeWallet(address = FREELANCER, networkPassphrase = PASSPHRASE) {
  return { address, networkPassphrase };
}

function makeAgreement(
  overrides: Partial<MilestoneActionAgreement> = {},
): MilestoneActionAgreement {
  return {
    status: "Active",
    freelancer: FREELANCER,
    ...overrides,
  };
}

function makeMilestone(
  overrides: Partial<SubmissionMilestone> = {},
): SubmissionMilestone {
  return {
    status: "Pending",
    deadline: "2000",
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv(
    "NEXT_PUBLIC_STAGEPAY_CONTRACT_ID",
    "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB",
  );
  vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", "https://soroban-testnet.stellar.org");
  vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", PASSPHRASE);
  vi.stubEnv(
    "NEXT_PUBLIC_XLM_SAC_ID",
    "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  );
  submitContractCallMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("submit-milestone service", () => {
  describe("eligibility", () => {
    const baseWallet = { isConnected: true, isTestnet: true, address: FREELANCER };

    it("allows the freelancer to submit Pending and RevisionRequested milestones", () => {
      expect(isSubmitMilestoneEligible(makeAgreement(), makeMilestone(), baseWallet, NOW)).toBe(true);
      expect(
        isSubmitMilestoneEligible(
          makeAgreement(),
          makeMilestone({ status: "RevisionRequested" }),
          baseWallet,
          NOW,
        ),
      ).toBe(true);
    });

    it("allows submission at the deadline but not after it", () => {
      expect(
        isSubmitMilestoneEligible(makeAgreement(), makeMilestone({ deadline: "1500" }), baseWallet, NOW),
      ).toBe(true);
      expect(
        isSubmitMilestoneEligible(makeAgreement(), makeMilestone({ deadline: "1499" }), baseWallet, NOW),
      ).toBe(false);
    });

    it("rejects non-Active agreements and non-submittable milestone states", () => {
      expect(
        isSubmitMilestoneEligible(makeAgreement({ status: "Accepted" }), makeMilestone(), baseWallet, NOW),
      ).toBe(false);
      for (const status of ["Submitted", "Disputed", "Released", "Refunded", "Split"] as const) {
        expect(
          isSubmitMilestoneEligible(makeAgreement(), makeMilestone({ status }), baseWallet, NOW),
        ).toBe(false);
      }
    });

    it("rejects the wrong wallet and disconnected or non-Testnet wallets", () => {
      expect(
        isSubmitMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, address: CLIENT }, NOW),
      ).toBe(false);
      expect(
        isSubmitMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, isConnected: false }, NOW),
      ).toBe(false);
      expect(
        isSubmitMilestoneEligible(makeAgreement(), makeMilestone(), { ...baseWallet, isTestnet: false }, NOW),
      ).toBe(false);
    });
  });

  describe("validation", () => {
    it("accepts a valid submission and lowercases the hash", () => {
      expect(
        validateSubmitMilestoneInput(
          " 7 ",
          0,
          "AB".repeat(32),
          makeWallet(),
          makeAgreement(),
          makeMilestone(),
          NOW,
        ),
      ).toEqual({ id: "7", index: 0, submissionHash: "ab".repeat(32) });
    });

    it("rejects invalid IDs, indexes and hashes", () => {
      for (const id of ["", "abc", "-1"]) {
        expect(() =>
          validateSubmitMilestoneInput(id, 0, HASH, makeWallet(), makeAgreement(), makeMilestone(), NOW),
        ).toThrow(SubmitMilestoneValidationError);
      }
      for (const index of [-1, 1.5, 4_294_967_296, Number.NaN]) {
        expect(() =>
          validateSubmitMilestoneInput("7", index, HASH, makeWallet(), makeAgreement(), makeMilestone(), NOW),
        ).toThrow(SubmitMilestoneValidationError);
      }
      for (const hash of ["", "abcd", "g".repeat(64), `${HASH}00`]) {
        expect(() =>
          validateSubmitMilestoneInput("7", 0, hash, makeWallet(), makeAgreement(), makeMilestone(), NOW),
        ).toThrow(SubmitMilestoneValidationError);
      }
    });

    it("rejects invalid wallet, wrong network and wrong role", () => {
      expect(() =>
        validateSubmitMilestoneInput("7", 0, HASH, makeWallet("bad"), makeAgreement(), makeMilestone(), NOW),
      ).toThrow(SubmitMilestoneValidationError);
      expect(() =>
        validateSubmitMilestoneInput(
          "7",
          0,
          HASH,
          makeWallet(FREELANCER, "Other network"),
          makeAgreement(),
          makeMilestone(),
          NOW,
        ),
      ).toThrow(SubmitMilestoneValidationError);
      expect(() =>
        validateSubmitMilestoneInput("7", 0, HASH, makeWallet(CLIENT), makeAgreement(), makeMilestone(), NOW),
      ).toThrow("must match the freelancer address");
    });

    it("rejects wrong state, wrong milestone state and passed deadline", () => {
      expect(() =>
        validateSubmitMilestoneInput(
          "7",
          0,
          HASH,
          makeWallet(),
          makeAgreement({ status: "Accepted" }),
          makeMilestone(),
          NOW,
        ),
      ).toThrow(SubmitMilestoneValidationError);
      expect(() =>
        validateSubmitMilestoneInput(
          "7",
          0,
          HASH,
          makeWallet(),
          makeAgreement(),
          makeMilestone({ status: "Submitted" }),
          NOW,
        ),
      ).toThrow(SubmitMilestoneValidationError);
      expect(() =>
        validateSubmitMilestoneInput(
          "7",
          0,
          HASH,
          makeWallet(),
          makeAgreement(),
          makeMilestone({ deadline: "1499" }),
          NOW,
        ),
      ).toThrow("deadline has passed");
    });
  });

  describe("encoding", () => {
    it("encodes id as u64, index as u32 and hash as 32 bytes", () => {
      const args = encodeSubmitMilestoneArgs("7", 2, HASH);
      expect(args).toHaveLength(3);
      expect(args[0].type).toBe("scvU64");
      expect(args[1].type).toBe("scvU32");
      expect(args[2].type).toBe("scvBytes");
      expect(scValToNative(args[0])).toBe(BigInt(7));
      expect(scValToNative(args[1])).toBe(2);
      const bytes = scValToNative(args[2]) as Uint8Array;
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes).toHaveLength(32);
      expect(bytes[0]).toBe(0xab);
      expect(bytes[31]).toBe(0xab);
    });
  });

  const liveMilestone = makeMilestone({ deadline: FUTURE_DEADLINE });

  describe("service outcomes", () => {
    it("calls submitContractCall with submit_milestone and the encoded args", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 12,
      });

      const result = await submitMilestone(
        "7",
        0,
        HASH,
        makeWallet(),
        makeAgreement(),
        liveMilestone,
      );

      expect(submitContractCallMock).toHaveBeenCalledTimes(1);
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("submit_milestone");
      expect(call.args).toHaveLength(3);
      expect(call.args[0].type).toBe("scvU64");
      expect(call.args[1].type).toBe("scvU32");
      expect(call.args[2].type).toBe("scvBytes");
      expect(call.wallet).toEqual({
        address: FREELANCER,
        networkPassphrase: PASSPHRASE,
      });
      expect(result.status).toBe("confirmed");
    });

    it("returns failed and pending results unchanged", async () => {
      submitContractCallMock.mockResolvedValueOnce({
        status: "failed",
        hash: "failed-hash",
        ledger: 5,
        resultCode: "tx_failed",
        message: "The transaction failed on-chain.",
      });
      expect(
        (
          await submitMilestone("7", 0, HASH, makeWallet(), makeAgreement(), liveMilestone)
        ).status,
      ).toBe("failed");
      submitContractCallMock.mockResolvedValueOnce({
        status: "pending",
        hash: "pending-hash",
        message: "still pending",
      });
      expect(
        (
          await submitMilestone("7", 0, HASH, makeWallet(), makeAgreement(), liveMilestone)
        ).status,
      ).toBe("pending");
    });

    it("propagates user rejection and simulation errors", async () => {
      submitContractCallMock.mockRejectedValueOnce(
        new ContractTransactionError("user_rejected", "rejected"),
      );
      await expect(
        submitMilestone("7", 0, HASH, makeWallet(), makeAgreement(), liveMilestone),
      ).rejects.toMatchObject({ kind: "user_rejected" });

      submitContractCallMock.mockRejectedValueOnce(
        new ContractTransactionError("simulation", "simulation failed", {
          hash: "sim-hash",
        }),
      );
      await expect(
        submitMilestone("7", 0, HASH, makeWallet(), makeAgreement(), liveMilestone),
      ).rejects.toMatchObject({ kind: "simulation", hash: "sim-hash" });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(
        submitMilestone("7", 0, "bad", makeWallet(), makeAgreement(), makeMilestone()),
      ).rejects.toBeInstanceOf(SubmitMilestoneValidationError);
      expect(submitContractCallMock).not.toHaveBeenCalled();
    });

    it("passes server, signer and polling options through", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "pending",
        hash: "pending-hash",
        message: "still pending",
      });
      const server = {} as never;
      const signTransaction = vi.fn();
      const sleep = vi.fn(async () => undefined);

      await submitMilestone(
        "7",
        0,
        HASH,
        makeWallet(),
        makeAgreement(),
        liveMilestone,
        {
          server,
          signTransaction,
          pollTimeoutMs: 1000,
          pollIntervalMs: 100,
          now: () => 123,
          sleep,
        },
      );

      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.server).toBe(server);
      expect(call.signTransaction).toBe(signTransaction);
      expect(call.pollTimeoutMs).toBe(1000);
      expect(call.pollIntervalMs).toBe(100);
      expect(call.sleep).toBe(sleep);
    });
  });
});
