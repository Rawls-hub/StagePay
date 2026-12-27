// @vitest-environment node

import {
  scValToNative,
  xdr,
  type rpc,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CreateAgreementValidationError,
  createAgreement,
  encodeCreateAgreementArgs,
  validateCreateAgreementInput,
  type CreateAgreementInput,
} from "./create-agreement";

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

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const VALID_FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const VALID_RESOLVER = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
const VALID_HASH = "ab".repeat(32);
const DEADLINE = "1766000000";
const TOTAL = "1000";

function makeWallet(address = CLIENT, networkPassphrase = "Test SDF Network ; September 2015") {
  return { address, networkPassphrase };
}

function makeInput(overrides: Partial<CreateAgreementInput> = {}): CreateAgreementInput {
  return {
    client: CLIENT,
    freelancer: VALID_FREELANCER,
    resolver: VALID_RESOLVER,
    totalAmount: TOTAL,
    milestones: [
      {
        amount: TOTAL,
        deliverableHash: VALID_HASH,
        deadline: DEADLINE,
      },
    ],
    ...overrides,
  };
}

function makeFakeServer(): rpc.Server {
  return {} as unknown as rpc.Server;
}

function asServer(server: rpc.Server): rpc.Server {
  return server;
}

function readMapEntries(scVal: xdr.ScVal): Map<string, xdr.ScVal> {
  if (!xdr.ScVal.is(scVal) || scVal.type !== "scvMap") {
    throw new Error("Expected an scvMap.");
  }
  const entries = scVal.map === null ? [] : scVal.map;
  const result = new Map<string, xdr.ScVal>();
  for (const entry of entries) {
    result.set(scValToNative(entry.key) as string, entry.val);
  }
  return result;
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB");
  vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", "https://soroban-testnet.stellar.org");
  vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", "Test SDF Network ; September 2015");
  vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
  submitContractCallMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("create-agreement service", () => {
  describe("validation", () => {
    it("accepts a valid input", () => {
      expect(() =>
        validateCreateAgreementInput(makeInput(), makeWallet()),
      ).not.toThrow();
    });

    it("rejects an invalid client address", () => {
      expect(() =>
        validateCreateAgreementInput(makeInput({ client: "not-an-address" }), makeWallet("not-an-address")),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects equal client and freelancer", () => {
      expect(() =>
        validateCreateAgreementInput(makeInput({ freelancer: CLIENT }), makeWallet()),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects equal client and resolver", () => {
      expect(() =>
        validateCreateAgreementInput(makeInput({ resolver: CLIENT }), makeWallet()),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects equal freelancer and resolver", () => {
      const input = makeInput({ freelancer: VALID_RESOLVER, resolver: VALID_RESOLVER });
      expect(() =>
        validateCreateAgreementInput(input, makeWallet()),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a wallet/client mismatch", () => {
      expect(() =>
        validateCreateAgreementInput(makeInput(), makeWallet(VALID_FREELANCER)),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a non-positive total amount", () => {
      expect(() =>
        validateCreateAgreementInput(makeInput({ totalAmount: "0" }), makeWallet()),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a total amount above i128 max", () => {
      expect(() =>
        validateCreateAgreementInput(
          makeInput({ totalAmount: "170141183460469231731687303715884105728" }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects an empty milestone list", () => {
      expect(() =>
        validateCreateAgreementInput(makeInput({ milestones: [] }), makeWallet()),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects more than 20 milestones", () => {
      const milestones = Array.from({ length: 21 }, () => ({
        amount: "1",
        deliverableHash: VALID_HASH,
        deadline: DEADLINE,
      }));
      // Keep the sum valid enough to reach the count check.
      expect(() =>
        validateCreateAgreementInput(
          makeInput({ totalAmount: "21", milestones }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a non-positive milestone amount", () => {
      expect(() =>
        validateCreateAgreementInput(
          makeInput({
            milestones: [{ amount: "0", deliverableHash: VALID_HASH, deadline: DEADLINE }],
          }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a milestone amount above i128 max", () => {
      expect(() =>
        validateCreateAgreementInput(
          makeInput({
            milestones: [
              {
                amount: "170141183460469231731687303715884105728",
                deliverableHash: VALID_HASH,
                deadline: DEADLINE,
              },
            ],
            totalAmount: "170141183460469231731687303715884105728",
          }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a sum mismatch", () => {
      expect(() =>
        validateCreateAgreementInput(
          makeInput({
            milestones: [{ amount: "999", deliverableHash: VALID_HASH, deadline: DEADLINE }],
          }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects an invalid deliverable hash length", () => {
      expect(() =>
        validateCreateAgreementInput(
          makeInput({
            milestones: [{ amount: TOTAL, deliverableHash: "abcd", deadline: DEADLINE }],
          }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a non-hex deliverable hash", () => {
      expect(() =>
        validateCreateAgreementInput(
          makeInput({
            milestones: [{ amount: TOTAL, deliverableHash: "g".repeat(64), deadline: DEADLINE }],
          }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a zero deadline", () => {
      expect(() =>
        validateCreateAgreementInput(
          makeInput({
            milestones: [{ amount: TOTAL, deliverableHash: VALID_HASH, deadline: "0" }],
          }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });

    it("rejects a deadline above u64 max", () => {
      expect(() =>
        validateCreateAgreementInput(
          makeInput({
            milestones: [
              { amount: TOTAL, deliverableHash: VALID_HASH, deadline: "18446744073709551616" },
            ],
          }),
          makeWallet(),
        ),
      ).toThrow(CreateAgreementValidationError);
    });
  });

  describe("encoding", () => {
    it("encodes arguments in the exact contract order", () => {
      const input = makeInput();
      const args = encodeCreateAgreementArgs(input);

      expect(args).toHaveLength(5);
      expect(args[0].type).toBe("scvAddress");
      expect(args[1].type).toBe("scvAddress");
      expect(args[2].type).toBe("scvAddress");
      expect(args[3].type).toBe("scvI128");
      expect(args[4].type).toBe("scvVec");
      expect(scValToNative(args[0])).toBe(CLIENT);
      expect(scValToNative(args[1])).toBe(VALID_FREELANCER);
      expect(scValToNative(args[2])).toBe(VALID_RESOLVER);
      expect(scValToNative(args[3])).toBe(BigInt(TOTAL));
    });

    it("encodes the milestone as an scvMap with symbol keys", () => {
      const args = encodeCreateAgreementArgs(makeInput());
      const milestone = (args[4] as { vec?: xdr.ScVal[] }).vec?.[0];

      expect(milestone).toBeDefined();
      expect(milestone?.type).toBe("scvMap");

      const entries = readMapEntries(milestone as xdr.ScVal);
      expect(entries.get("amount")?.type).toBe("scvI128");
      expect(entries.get("deadline")?.type).toBe("scvU64");
      expect(entries.get("deliverable_hash")?.type).toBe("scvBytes");
      expect(scValToNative(entries.get("amount") as xdr.ScVal)).toBe(BigInt(TOTAL));
      expect(scValToNative(entries.get("deadline") as xdr.ScVal)).toBe(BigInt(DEADLINE));

      const hashBytes = scValToNative(entries.get("deliverable_hash") as xdr.ScVal);
      expect(hashBytes).toBeInstanceOf(Uint8Array);
      expect((hashBytes as Uint8Array).length).toBe(32);
    });

    it("encodes multiple milestones as one scvVec", () => {
      const input = makeInput({
        totalAmount: "2000",
        milestones: [
          { amount: "1000", deliverableHash: VALID_HASH, deadline: DEADLINE },
          { amount: "1000", deliverableHash: VALID_HASH, deadline: DEADLINE },
        ],
      });
      const args = encodeCreateAgreementArgs(input);
      expect((args[4] as { vec?: xdr.ScVal[] }).vec).toHaveLength(2);
    });
  });

  describe("service outcomes", () => {
    it("calls submitContractCall with create_agreement and the encoded args", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 123,
        returnValue: BigInt("7"),
      });

      const result = await createAgreement(makeInput(), makeWallet());

      expect(submitContractCallMock).toHaveBeenCalledTimes(1);
      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.functionName).toBe("create_agreement");
      expect(call.args).toHaveLength(5);
      expect(call.wallet.address).toBe(CLIENT);
      expect(result.status).toBe("confirmed");
      if (result.status === "confirmed") {
        expect(result.agreementId).toBe("7");
        expect(result.hash).toBe("tx-hash");
        expect(result.ledger).toBe(123);
      }
    });

    it("decodes a numeric confirmed return value", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 1,
        returnValue: 42,
      });

      const result = await createAgreement(makeInput(), makeWallet());
      if (result.status === "confirmed") {
        expect(result.agreementId).toBe("42");
      }
    });

    it("decodes a string confirmed return value", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 1,
        returnValue: "99",
      });

      const result = await createAgreement(makeInput(), makeWallet());
      if (result.status === "confirmed") {
        expect(result.agreementId).toBe("99");
      }
    });

    it("throws when the confirmed return value is missing", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 1,
      });

      await expect(createAgreement(makeInput(), makeWallet())).rejects.toBeInstanceOf(
        CreateAgreementValidationError,
      );
    });

    it("throws when the confirmed return value is invalid", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "confirmed",
        hash: "tx-hash",
        ledger: 1,
        returnValue: "not-a-u64",
      });

      await expect(createAgreement(makeInput(), makeWallet())).rejects.toBeInstanceOf(
        CreateAgreementValidationError,
      );
    });

    it("returns a failed transaction result", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "failed",
        hash: "tx-hash",
        ledger: 5,
        resultCode: "tx_failed",
        message: "The transaction failed on-chain.",
      });

      const result = await createAgreement(makeInput(), makeWallet());
      expect(result.status).toBe("failed");
      if (result.status === "failed") {
        expect(result.hash).toBe("tx-hash");
        expect(result.ledger).toBe(5);
        expect(result.resultCode).toBe("tx_failed");
      }
    });

    it("returns a pending transaction result", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "pending",
        hash: "tx-hash",
        message: "still pending",
      });

      const result = await createAgreement(makeInput(), makeWallet());
      expect(result.status).toBe("pending");
      if (result.status === "pending") {
        expect(result.hash).toBe("tx-hash");
      }
    });

    it("throws on user rejection", async () => {
      submitContractCallMock.mockRejectedValue(
        new ContractTransactionError("user_rejected", "rejected", { hash: "tx-hash" }),
      );

      await expect(createAgreement(makeInput(), makeWallet())).rejects.toMatchObject({
        kind: "user_rejected",
        hash: "tx-hash",
      });
    });

    it("throws on simulation failure", async () => {
      submitContractCallMock.mockRejectedValue(
        new ContractTransactionError("simulation", "simulation failed", {
          hash: "tx-hash",
          contractErrorCode: 12,
        }),
      );

      await expect(createAgreement(makeInput(), makeWallet())).rejects.toMatchObject({
        kind: "simulation",
        contractErrorCode: 12,
      });
    });

    it("throws on submission error", async () => {
      submitContractCallMock.mockRejectedValue(
        new ContractTransactionError("submission", "not submitted", { hash: "tx-hash" }),
      );

      await expect(createAgreement(makeInput(), makeWallet())).rejects.toMatchObject({
        kind: "submission",
        hash: "tx-hash",
      });
    });

    it("throws on RPC error", async () => {
      submitContractCallMock.mockRejectedValue(
        new ContractTransactionError("rpc", "rpc failed", { hash: "tx-hash" }),
      );

      await expect(createAgreement(makeInput(), makeWallet())).rejects.toMatchObject({
        kind: "rpc",
        hash: "tx-hash",
      });
    });

    it("validates before calling submitContractCall", async () => {
      await expect(
        createAgreement(makeInput({ totalAmount: "0" }), makeWallet()),
      ).rejects.toBeInstanceOf(CreateAgreementValidationError);

      expect(submitContractCallMock).not.toHaveBeenCalled();
    });

    it("passes server and polling options through", async () => {
      submitContractCallMock.mockResolvedValue({
        status: "pending",
        hash: "tx-hash",
        message: "pending",
      });
      const server = makeFakeServer();
      const sleep = vi.fn(async () => undefined);

      await createAgreement(makeInput(), makeWallet(), {
        server: asServer(server),
        pollTimeoutMs: 1000,
        pollIntervalMs: 100,
        now: () => 123,
        sleep,
      });

      const call = submitContractCallMock.mock.calls[0][0];
      expect(call.server).toBe(server);
      expect(call.pollTimeoutMs).toBe(1000);
      expect(call.pollIntervalMs).toBe(100);
      expect(call.now).toBeDefined();
      expect(call.sleep).toBe(sleep);
    });
  });
});