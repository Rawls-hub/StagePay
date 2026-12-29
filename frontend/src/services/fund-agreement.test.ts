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
  FundAgreementValidationError,
  encodeFundAgreementArgs,
  fundAgreement,
  getFundingSummary,
  isFundAgreementEligible,
  validateFundAgreementInput,
  type FundingAgreement,
} from "./fund-agreement";

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const PASSPHRASE = "Test SDF Network ; September 2015";

function makeWallet(address = CLIENT, networkPassphrase = PASSPHRASE) {
  return { address, networkPassphrase };
}

function makeAgreement(
  overrides: Partial<FundingAgreement> = {},
): FundingAgreement {
  return {
    status: "Accepted",
    client: CLIENT,
    totalAmount: "10000000",
    totalDeposited: "0",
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

describe("fund-agreement service", () => {
  describe("eligibility", () => {
    const baseWallet = { isConnected: true, isTestnet: true, address: CLIENT };

    it("allows Accepted and Active agreements for the client on Testnet", () => {
      expect(
        isFundAgreementEligible({ status: "Accepted", client: CLIENT }, baseWallet),
      ).toBe(true);
      expect(
        isFundAgreementEligible({ status: "Active", client: CLIENT }, baseWallet),
      ).toBe(true);
    });

    it("rejects Created, Completed and Cancelled agreements", () => {
      for (const status of ["Created", "Completed", "Cancelled"] as const) {
        expect(
          isFundAgreementEligible({ status, client: CLIENT }, baseWallet),
        ).toBe(false);
      }
    });

    it("rejects a wallet that is not the stored client", () => {
      expect(
        isFundAgreementEligible(
          { status: "Accepted", client: CLIENT },
          { ...baseWallet, address: FREELANCER },
        ),
      ).toBe(false);
    });

    it("rejects a disconnected or non-Testnet wallet", () => {
      expect(
        isFundAgreementEligible(
          { status: "Accepted", client: CLIENT },
          { ...baseWallet, isConnected: false },
        ),
      ).toBe(false);
      expect(
        isFundAgreementEligible(
          { status: "Accepted", client: CLIENT },
          { ...baseWallet, isTestnet: false },
        ),
      ).toBe(false);
    });
  });

  describe("funding summary", () => {
    it("calculates remaining for partial and full funding", () => {
      expect(
        getFundingSummary({ totalAmount: "10000000", totalDeposited: "0" }),
      ).toEqual({
        totalAmount: "10000000",
        depositedAmount: "0",
        remainingAmount: "10000000",
      });
      expect(
        getFundingSummary({
          totalAmount: "10000000",
          totalDeposited: "4000000",
        }),
      ).toEqual({
        totalAmount: "10000000",
        depositedAmount: "4000000",
        remainingAmount: "6000000",
      });
      expect(
        getFundingSummary({
          totalAmount: "10000000",
          totalDeposited: "10000000",
        }).remainingAmount,
      ).toBe("0");
    });

    it("never shows a negative remaining balance", () => {
      expect(
        getFundingSummary({
          totalAmount: "10000000",
          totalDeposited: "12000000",
        }).remainingAmount,
      ).toBe("0");
    });
  });

  describe("validation", () => {
    it("accepts a valid partial or full funding amount", () => {
      expect(
        validateFundAgreementInput(
          "7",
          "4000000",
          makeWallet(),
          makeAgreement(),
        ),
      ).toEqual({ id: "7", amount: "4000000" });
      expect(
        validateFundAgreementInput(
          " 7 ",
          "10000000",
          makeWallet(),
          makeAgreement(),
        ),
      ).toEqual({ id: "7", amount: "10000000" });
    });

    it("rejects invalid agreement IDs", () => {
      for (const id of ["", "abc", "-1", "1.5", "18446744073709551616"]) {
        expect(() =>
          validateFundAgreementInput(id, "1000000", makeWallet(), makeAgreement()),
        ).toThrow(FundAgreementValidationError);
      }
    });

    it("rejects zero, negative, non-integer and malformed amounts", () => {
      for (const amount of ["0", "-1", "1.5", "abc", "", " 100"]) {
        expect(() =>
          validateFundAgreementInput(
            "7",
            amount,
            makeWallet(),
            makeAgreement(),
          ),
        ).toThrow(FundAgreementValidationError);
      }
    });

    it("rejects an amount above the remaining balance", () => {
      expect(() =>
        validateFundAgreementInput(
          "7",
          "10000001",
          makeWallet(),
          makeAgreement(),
        ),
      ).toThrow("exceeds the remaining balance");
      expect(() =>
        validateFundAgreementInput(
          "7",
          "6000001",
          makeWallet(),
          makeAgreement({ totalDeposited: "4000000" }),
        ),
      ).toThrow("exceeds the remaining balance");
    });

    it("rejects funding when the agreement is not Accepted or Active", () => {
      for (const status of ["Created", "Completed", "Cancelled"] as const) {
        expect(() =>
          validateFundAgreementInput(
            "7",
            "1000000",
            makeWallet(),
            makeAgreement({ status }),
          ),
        ).toThrow(FundAgreementValidationError);
      }
    });

    it("rejects a wallet that is not the client", () => {
      expect(() =>
        validateFundAgreementInput(
          "7",
          "1000000",
          makeWallet(FREELANCER),
          makeAgreement(),
        ),
      ).toThrow("must match the client address");
    });

    it("rejects an invalid wallet address or wrong network", () => {
      expect(() =>
        validateFundAgreementInput(
          "7",
          "1000000",
          makeWallet("not-an-address"),
          makeAgreement(),
        ),
      ).toThrow(FundAgreementValidationError);
      expect(() =>
        validateFundAgreementInput(
          "7",
          "1000000",
          makeWallet(CLIENT, "Other network"),
          makeAgreement(),
        ),
      ).toThrow(FundAgreementValidationError);
    });
  });

  describe("encoding", () => {
    it("encodes id as u64 and amount as i128 in contract order", () => {
      const args = encodeFundAgreementArgs("7", "4000000");

      expect(args).toHaveLength(2);
      expect(args[0].type).toBe("scvU64");
      expect(args[1].type).toBe("scvI128");
      expect(scValToNative(args[0])).toBe(BigInt(7));
      expect(scValToNative(args[1])).toBe(BigInt(4000000));
    });

    it("keeps large amounts exact", () => {
      const amount = "170141183460469231731687303715884105727";
      const args = encodeFundAgreementArgs("18446744073709551615", amount);
      expect((args[0] as { u64?: bigint }).u64).toBe(
        BigInt("18446744073709551615"),
      );
      expect(scValToNative(args[1])).toBe(BigInt(amount));
    });
  });

  describe("service outcomes", () => {
    it("calls submitContractCall with fund and the encoded args", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 12,
      });

      const result = await fundAgreement(
        "7",
        "4000000",
        makeWallet(),
        makeAgreement(),
      );

      expect(submitContractCallMock).toHaveBeenCalledTimes(1);
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("fund");
      expect(call.args).toHaveLength(2);
      expect(call.args[0].type).toBe("scvU64");
      expect(call.args[1].type).toBe("scvI128");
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
          await fundAgreement("7", "4000000", makeWallet(), makeAgreement())
        ).status,
      ).toBe("failed");

      submitContractCallMock.mockResolvedValueOnce({
        status: "pending",
        hash: "pending-hash",
        message: "still pending",
      });
      expect(
        (
          await fundAgreement("7", "4000000", makeWallet(), makeAgreement())
        ).status,
      ).toBe("pending");
    });

    it("propagates user rejection and simulation errors", async () => {
      submitContractCallMock.mockRejectedValueOnce(
        new ContractTransactionError("user_rejected", "rejected"),
      );
      await expect(
        fundAgreement("7", "4000000", makeWallet(), makeAgreement()),
      ).rejects.toMatchObject({ kind: "user_rejected" });

      submitContractCallMock.mockRejectedValueOnce(
        new ContractTransactionError("simulation", "simulation failed", {
          contractErrorCode: 2,
        }),
      );
      await expect(
        fundAgreement("7", "4000000", makeWallet(), makeAgreement()),
      ).rejects.toMatchObject({ kind: "simulation", contractErrorCode: 2 });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(
        fundAgreement("7", "0", makeWallet(), makeAgreement()),
      ).rejects.toBeInstanceOf(FundAgreementValidationError);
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

      await fundAgreement("7", "4000000", makeWallet(), makeAgreement(), {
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
