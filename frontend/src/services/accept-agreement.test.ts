// @vitest-environment node

import { scValToNative, xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { submitContractCallMock } = vi.hoisted(() => ({
  submitContractCallMock: vi.fn(),
}));

vi.mock("./transactions", () => ({
  submitContractCall: submitContractCallMock,
  ContractTransactionError: class ContractTransactionError extends Error {
    readonly kind: string;
    readonly hash?: string;
    readonly contractErrorCode?: number;
    readonly resultCode?: string;
    constructor(
      kind: string,
      message: string,
      options: {
        hash?: string;
        contractErrorCode?: number;
        resultCode?: string;
      } = {},
    ) {
      super(message);
      this.name = "ContractTransactionError";
      this.kind = kind;
      this.hash = options.hash;
      this.contractErrorCode = options.contractErrorCode;
      this.resultCode = options.resultCode;
    }
  },
}));

import { ContractTransactionError } from "./transactions";
import {
  AcceptAgreementValidationError,
  acceptAgreement,
  encodeAcceptAgreementArgs,
  isAcceptAgreementEligible,
  validateAcceptAgreementInput,
} from "./accept-agreement";

const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const OTHER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const PASSPHRASE = "Test SDF Network ; September 2015";

function makeWallet(
  address = FREELANCER,
  networkPassphrase = PASSPHRASE,
) {
  return { address, networkPassphrase };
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

describe("accept-agreement service", () => {
  describe("eligibility", () => {
    const baseWallet = {
      isConnected: true,
      isTestnet: true,
      address: FREELANCER,
    };

    it("allows a Created agreement for the connected Testnet freelancer", () => {
      expect(
        isAcceptAgreementEligible(
          { status: "Created", freelancer: FREELANCER },
          baseWallet,
        ),
      ).toBe(true);
    });

    it("rejects non-Created agreements", () => {
      for (const status of ["Accepted", "Active", "Completed", "Cancelled"] as const) {
        expect(
          isAcceptAgreementEligible(
            { status, freelancer: FREELANCER },
            baseWallet,
          ),
        ).toBe(false);
      }
    });

    it("rejects a wallet that is not the stored freelancer", () => {
      expect(
        isAcceptAgreementEligible(
          { status: "Created", freelancer: FREELANCER },
          { ...baseWallet, address: OTHER },
        ),
      ).toBe(false);
    });

    it("rejects a disconnected wallet or a non-Testnet wallet", () => {
      expect(
        isAcceptAgreementEligible(
          { status: "Created", freelancer: FREELANCER },
          { ...baseWallet, isConnected: false },
        ),
      ).toBe(false);
      expect(
        isAcceptAgreementEligible(
          { status: "Created", freelancer: FREELANCER },
          { ...baseWallet, isTestnet: false },
        ),
      ).toBe(false);
    });
  });

  describe("validation", () => {
    it("accepts a valid agreement ID and wallet", () => {
      expect(validateAcceptAgreementInput("7", makeWallet())).toBe("7");
      expect(validateAcceptAgreementInput(" 7 ", makeWallet())).toBe("7");
    });

    it("rejects invalid agreement IDs", () => {
      for (const id of ["", "abc", "-1", "1.5", "18446744073709551616"]) {
        expect(() => validateAcceptAgreementInput(id, makeWallet())).toThrow(
          AcceptAgreementValidationError,
        );
      }
    });

    it("rejects an invalid wallet address", () => {
      expect(() =>
        validateAcceptAgreementInput("7", makeWallet("not-an-address")),
      ).toThrow(AcceptAgreementValidationError);
    });

    it("rejects a wallet on a different network", () => {
      expect(() =>
        validateAcceptAgreementInput("7", makeWallet(FREELANCER, "Other network")),
      ).toThrow(AcceptAgreementValidationError);
    });
  });

  describe("encoding", () => {
    it("encodes the agreement ID as one u64 argument", () => {
      const args = encodeAcceptAgreementArgs("7");

      expect(args).toHaveLength(1);
      expect(args[0].type).toBe("scvU64");
      expect(scValToNative(args[0])).toBe(BigInt(7));
      expect((args[0] as { u64?: bigint }).u64).toBe(BigInt(7));
    });

    it("keeps large u64 IDs exact", () => {
      const args = encodeAcceptAgreementArgs("18446744073709551615");
      expect((args[0] as { u64?: bigint }).u64).toBe(
        BigInt("18446744073709551615"),
      );
    });
  });

  describe("service outcomes", () => {
    it("calls submitContractCall with accept_agreement and the encoded ID", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 123,
      });

      const result = await acceptAgreement("7", makeWallet());

      expect(submitContractCallMock).toHaveBeenCalledTimes(1);
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("accept_agreement");
      expect(call.args).toHaveLength(1);
      expect(call.args[0].type).toBe("scvU64");
      expect(call.wallet).toEqual({
        address: FREELANCER,
        networkPassphrase: PASSPHRASE,
      });
      expect(result).toEqual({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 123,
      });
    });

    it("returns failed and pending results unchanged", async () => {
      submitContractCallMock.mockResolvedValueOnce({
        status: "failed",
        hash: "failed-hash",
        ledger: 5,
        resultCode: "tx_failed",
        message: "The transaction failed on-chain.",
      });

      const failed = await acceptAgreement("7", makeWallet());
      expect(failed.status).toBe("failed");

      submitContractCallMock.mockResolvedValueOnce({
        status: "pending",
        hash: "pending-hash",
        message: "still pending",
      });

      const pending = await acceptAgreement("7", makeWallet());
      expect(pending.status).toBe("pending");
    });

    it("propagates user rejection and simulation errors", async () => {
      submitContractCallMock.mockRejectedValueOnce(
        new ContractTransactionError("user_rejected", "rejected", {
          hash: "tx-hash",
        }),
      );
      await expect(acceptAgreement("7", makeWallet())).rejects.toMatchObject({
        kind: "user_rejected",
        hash: "tx-hash",
      });

      submitContractCallMock.mockRejectedValueOnce(
        new ContractTransactionError("simulation", "simulation failed", {
          contractErrorCode: 2,
        }),
      );
      await expect(acceptAgreement("7", makeWallet())).rejects.toMatchObject({
        kind: "simulation",
        contractErrorCode: 2,
      });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(
        acceptAgreement("abc", makeWallet()),
      ).rejects.toBeInstanceOf(AcceptAgreementValidationError);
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

      await acceptAgreement("7", makeWallet(), {
        server,
        signTransaction,
        pollTimeoutMs: 1000,
        pollIntervalMs: 100,
        now: () => 123,
        sleep,
      });

      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.server).toBe(server);
      expect(call.signTransaction).toBe(signTransaction);
      expect(call.pollTimeoutMs).toBe(1000);
      expect(call.pollIntervalMs).toBe(100);
      expect(call.sleep).toBe(sleep);
    });
  });
});
