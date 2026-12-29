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
  RequestRevisionValidationError,
  encodeRequestRevisionArgs,
  isRequestRevisionEligible,
  requestRevision,
  reviewDeadlineSeconds,
  validateRequestRevisionInput,
  type RevisionAgreement,
  type RevisionMilestone,
} from "./request-revision";

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const PASSPHRASE = "Test SDF Network ; September 2015";
const HASH = "cd".repeat(32);
const SUBMITTED_AT = 5000;
const NOW = SUBMITTED_AT + 100;

function makeWallet(address = CLIENT, networkPassphrase = PASSPHRASE) {
  return { address, networkPassphrase };
}

function makeAgreement(
  overrides: Partial<RevisionAgreement> = {},
): RevisionAgreement {
  return { status: "Active", client: CLIENT, ...overrides };
}

function makeMilestone(
  overrides: Partial<RevisionMilestone> = {},
): RevisionMilestone {
  return {
    status: "Submitted",
    submittedAt: String(SUBMITTED_AT),
    revisionCount: 0,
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

describe("request-revision service", () => {
  describe("eligibility", () => {
    const baseWallet = { isConnected: true, isTestnet: true, address: CLIENT };

    it("allows the client on a Submitted milestone before the review deadline", () => {
      expect(
        isRequestRevisionEligible(makeAgreement(), makeMilestone(), baseWallet, NOW),
      ).toBe(true);
      expect(reviewDeadlineSeconds(makeMilestone())).toBe(
        SUBMITTED_AT + 259_200,
      );
    });

    it("rejects at or after the review deadline", () => {
      expect(
        isRequestRevisionEligible(
          makeAgreement(),
          makeMilestone(),
          baseWallet,
          SUBMITTED_AT + 259_200,
        ),
      ).toBe(false);
      expect(
        isRequestRevisionEligible(
          makeAgreement(),
          makeMilestone(),
          baseWallet,
          SUBMITTED_AT + 259_201,
        ),
      ).toBe(false);
    });

    it("rejects the revision limit, wrong status and wrong role", () => {
      expect(
        isRequestRevisionEligible(
          makeAgreement(),
          makeMilestone({ revisionCount: 3 }),
          baseWallet,
          NOW,
        ),
      ).toBe(false);
      expect(
        isRequestRevisionEligible(
          makeAgreement(),
          makeMilestone({ status: "Pending" }),
          baseWallet,
          NOW,
        ),
      ).toBe(false);
      expect(
        isRequestRevisionEligible(
          makeAgreement({ status: "Accepted" }),
          makeMilestone(),
          baseWallet,
          NOW,
        ),
      ).toBe(false);
      expect(
        isRequestRevisionEligible(makeAgreement(), makeMilestone(), {
          ...baseWallet,
          address: FREELANCER,
        }, NOW),
      ).toBe(false);
      expect(
        isRequestRevisionEligible(makeAgreement(), makeMilestone(), {
          ...baseWallet,
          isConnected: false,
        }, NOW),
      ).toBe(false);
      expect(
        isRequestRevisionEligible(makeAgreement(), makeMilestone(), {
          ...baseWallet,
          isTestnet: false,
        }, NOW),
      ).toBe(false);
    });
  });

  describe("validation", () => {
    it("accepts a valid request and lowercases the feedback hash", () => {
      expect(
        validateRequestRevisionInput(
          " 7 ",
          1,
          "CD".repeat(32),
          makeWallet(),
          makeAgreement(),
          makeMilestone(),
          NOW,
        ),
      ).toEqual({ id: "7", index: 1, feedbackHash: "cd".repeat(32) });
    });

    it("rejects invalid IDs, indexes and hashes", () => {
      for (const id of ["", "abc", "-1"]) {
        expect(() =>
          validateRequestRevisionInput(id, 0, HASH, makeWallet(), makeAgreement(), makeMilestone(), NOW),
        ).toThrow(RequestRevisionValidationError);
      }
      for (const index of [-1, 1.5, 4_294_967_296, Number.NaN]) {
        expect(() =>
          validateRequestRevisionInput("7", index, HASH, makeWallet(), makeAgreement(), makeMilestone(), NOW),
        ).toThrow(RequestRevisionValidationError);
      }
      for (const hash of ["", "abcd", "g".repeat(64)]) {
        expect(() =>
          validateRequestRevisionInput("7", 0, hash, makeWallet(), makeAgreement(), makeMilestone(), NOW),
        ).toThrow(RequestRevisionValidationError);
      }
    });

    it("rejects wrong wallet, network, role and state", () => {
      expect(() =>
        validateRequestRevisionInput("7", 0, HASH, makeWallet("bad"), makeAgreement(), makeMilestone(), NOW),
      ).toThrow(RequestRevisionValidationError);
      expect(() =>
        validateRequestRevisionInput(
          "7",
          0,
          HASH,
          makeWallet(CLIENT, "Other network"),
          makeAgreement(),
          makeMilestone(),
          NOW,
        ),
      ).toThrow(RequestRevisionValidationError);
      expect(() =>
        validateRequestRevisionInput("7", 0, HASH, makeWallet(FREELANCER), makeAgreement(), makeMilestone(), NOW),
      ).toThrow("must match the client address");
      expect(() =>
        validateRequestRevisionInput(
          "7",
          0,
          HASH,
          makeWallet(),
          makeAgreement({ status: "Created" }),
          makeMilestone(),
          NOW,
        ),
      ).toThrow(RequestRevisionValidationError);
      expect(() =>
        validateRequestRevisionInput(
          "7",
          0,
          HASH,
          makeWallet(),
          makeAgreement(),
          makeMilestone({ status: "Pending" }),
          NOW,
        ),
      ).toThrow(RequestRevisionValidationError);
    });

    it("rejects an ended review period and the revision limit", () => {
      expect(() =>
        validateRequestRevisionInput(
          "7",
          0,
          HASH,
          makeWallet(),
          makeAgreement(),
          makeMilestone(),
          SUBMITTED_AT + 259_200,
        ),
      ).toThrow("review period");
      expect(() =>
        validateRequestRevisionInput(
          "7",
          0,
          HASH,
          makeWallet(),
          makeAgreement(),
          makeMilestone({ revisionCount: 3 }),
          NOW,
        ),
      ).toThrow("maximum number of revisions");
    });
  });

  describe("encoding", () => {
    it("encodes id as u64, index as u32 and feedback hash as 32 bytes", () => {
      const args = encodeRequestRevisionArgs("7", 1, HASH);
      expect(args).toHaveLength(3);
      expect(args[0].type).toBe("scvU64");
      expect(args[1].type).toBe("scvU32");
      expect(args[2].type).toBe("scvBytes");
      expect(scValToNative(args[0])).toBe(BigInt(7));
      expect(scValToNative(args[1])).toBe(1);
      const bytes = scValToNative(args[2]) as Uint8Array;
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes).toHaveLength(32);
      expect(bytes[0]).toBe(0xcd);
    });
  });

  const liveMilestone = makeMilestone({
    submittedAt: String(Math.floor(Date.now() / 1000)),
  });

  describe("service outcomes", () => {
    it("calls submitContractCall with request_revision and the encoded args", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 12,
      });

      const result = await requestRevision(
        "7",
        1,
        HASH,
        makeWallet(),
        makeAgreement(),
        liveMilestone,
      );

      expect(submitContractCallMock).toHaveBeenCalledTimes(1);
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("request_revision");
      expect(call.args).toHaveLength(3);
      expect(call.args[2].type).toBe("scvBytes");
      expect(call.wallet).toEqual({
        address: CLIENT,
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
          await requestRevision("7", 1, HASH, makeWallet(), makeAgreement(), liveMilestone)
        ).status,
      ).toBe("failed");
      submitContractCallMock.mockResolvedValueOnce({
        status: "pending",
        hash: "pending-hash",
        message: "still pending",
      });
      expect(
        (
          await requestRevision("7", 1, HASH, makeWallet(), makeAgreement(), liveMilestone)
        ).status,
      ).toBe("pending");
    });

    it("propagates user rejection and simulation errors", async () => {
      submitContractCallMock.mockRejectedValueOnce(
        new ContractTransactionError("user_rejected", "rejected"),
      );
      await expect(
        requestRevision("7", 1, HASH, makeWallet(), makeAgreement(), liveMilestone),
      ).rejects.toMatchObject({ kind: "user_rejected" });

      submitContractCallMock.mockRejectedValueOnce(
        new ContractTransactionError("simulation", "simulation failed", {
          hash: "sim-hash",
        }),
      );
      await expect(
        requestRevision("7", 1, HASH, makeWallet(), makeAgreement(), liveMilestone),
      ).rejects.toMatchObject({ kind: "simulation", hash: "sim-hash" });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(
        requestRevision("7", 1, "bad", makeWallet(), makeAgreement(), makeMilestone()),
      ).rejects.toBeInstanceOf(RequestRevisionValidationError);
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

      await requestRevision(
        "7",
        1,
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
