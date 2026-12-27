// @vitest-environment node

import type { rpc } from "@stellar/stellar-sdk";
import { xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FIXTURE_CONTRACT_ID,
  FIXTURE_FREELANCER,
  FIXTURE_INPUT,
  FIXTURE_PASSPHRASE,
  FIXTURE_RPC_URL,
  FIXTURE_TRANSACTION,
  FIXTURE_TRANSACTION_HASH,
  FIXTURE_XLM_SAC_ID,
  buildAgreementScVal,
  buildCreateAgreementOperation,
  buildCreateAgreementTransaction,
  buildGetTransactionResponse,
  buildMilestonesScVal,
  buildSimulationResponse,
  buildTransactionResult,
  fixtureAddress,
  fixtureBytes32,
  fixtureI128,
  fixtureStruct,
  fixtureU32,
  fixtureU64,
  hashTransactionHex,
  type BuildCreateAgreementOptions,
} from "@/test/create-agreement-fixtures";
import {
  RecoveredAgreementVerificationError,
  verifyRecoveredCreateAgreement,
} from "./recovered-create-agreement";
import { ContractTransactionError } from "./transactions";

type FakeServer = {
  getNetwork: ReturnType<typeof vi.fn>;
  getTransaction: ReturnType<typeof vi.fn>;
  simulateTransaction: ReturnType<typeof vi.fn>;
};

function makeServer(): FakeServer {
  return {
    getNetwork: vi.fn(),
    getTransaction: vi.fn(),
    simulateTransaction: vi.fn(),
  };
}

function asServer(fake: FakeServer): rpc.Server {
  return fake as unknown as rpc.Server;
}

function queueAgreementReads(
  fake: FakeServer,
  options: {
    agreement?: Record<string, unknown>;
    milestones?: Record<string, unknown>;
  } = {},
): void {
  fake.simulateTransaction.mockResolvedValueOnce(
    options.agreement ??
      buildSimulationResponse(buildAgreementScVal()),
  );
  fake.simulateTransaction.mockResolvedValueOnce(
    options.milestones ??
      buildSimulationResponse(buildMilestonesScVal()),
  );
}

async function expectVerificationError(
  promise: Promise<unknown>,
  messagePart: string,
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(
    RecoveredAgreementVerificationError,
  );
  await expect(promise).rejects.toThrow(messagePart);
}

function validArgs(): xdr.ScVal[] {
  return [
    fixtureAddress(FIXTURE_INPUT.client),
    fixtureAddress(FIXTURE_INPUT.freelancer),
    fixtureAddress(FIXTURE_INPUT.resolver),
    fixtureI128(FIXTURE_INPUT.totalAmount),
    milestoneVectorWith({}),
  ];
}

function milestoneVectorWith(
  overrides: Record<string, xdr.ScVal | undefined>,
  amount = "1000",
): xdr.ScVal {
  return xdr.ScVal.scvVec([
    fixtureStruct({
      amount: fixtureI128(amount),
      deliverable_hash: fixtureBytes32(FIXTURE_INPUT.milestones[0].deliverableHash),
      deadline: fixtureU64(FIXTURE_INPUT.milestones[0].deadline),
      ...overrides,
    }),
  ]);
}

describe("verifyRecoveredCreateAgreement", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", FIXTURE_CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", FIXTURE_RPC_URL);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", FIXTURE_PASSPHRASE);
    vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", FIXTURE_XLM_SAC_ID);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("confirms a valid matching transaction and agreement", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(FIXTURE_TRANSACTION),
    );
    queueAgreementReads(server);

    const result = await verifyRecoveredCreateAgreement(
      FIXTURE_TRANSACTION_HASH,
      asServer(server), FIXTURE_INPUT.client,
    );

    expect(result).toEqual({
      status: "confirmed",
      hash: FIXTURE_TRANSACTION_HASH,
      ledger: 900,
      returnValue: BigInt(7),
      agreementId: "7",
    });
    expect(server.getNetwork).toHaveBeenCalledTimes(1);
    expect(server.getTransaction).toHaveBeenCalledWith(
      FIXTURE_TRANSACTION_HASH,
    );
    expect(server.simulateTransaction).toHaveBeenCalledTimes(2);
  });

  it("rejects a transaction whose envelope hash does not match the requested hash", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(FIXTURE_TRANSACTION),
    );

    await expectVerificationError(
      verifyRecoveredCreateAgreement("11".repeat(32), asServer(server), FIXTURE_INPUT.client),
      "does not match the requested transaction hash",
    );
  });

  it("rejects a missing or malformed transaction envelope", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });

    server.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, {
        transactionHash: FIXTURE_TRANSACTION_HASH,
        envelopeXdr: undefined,
      }),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "does not include a transaction envelope",
    );

    server.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, {
        transactionHash: FIXTURE_TRANSACTION_HASH,
        envelopeXdr: "not-a-valid-envelope",
      }),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "envelope is malformed",
    );
  });

  it("rejects a fee-bump transaction envelope", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    const { TransactionBuilder } = await import("@stellar/stellar-sdk");
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      FIXTURE_FREELANCER,
      "200",
      FIXTURE_TRANSACTION,
      FIXTURE_PASSPHRASE,
    );
    const feeBumpHash = hashTransactionHex(feeBump);
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, {
        transactionHash: feeBumpHash,
        envelopeXdr: feeBump.toXdr(),
      }),
    );

    await expectVerificationError(
      verifyRecoveredCreateAgreement(feeBumpHash, asServer(server), FIXTURE_INPUT.client),
      "Fee-bump transactions are not supported",
    );
  });

  it("rejects an RPC on a different network without reading the transaction", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({
      passphrase: "Public Global Stellar Network ; September 2015",
    });

    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "does not match the configured Stellar network",
    );
    expect(server.getTransaction).not.toHaveBeenCalled();
  });

  it("rejects a transaction that invokes the wrong contract", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    const wrongContract = buildCreateAgreementTransaction({
      contractId: FIXTURE_XLM_SAC_ID,
    });
    const wrongHash = hashTransactionHex(wrongContract);
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(wrongContract, {
        transactionHash: wrongHash,
      }),
    );

    await expectVerificationError(
      verifyRecoveredCreateAgreement(wrongHash, asServer(server), FIXTURE_INPUT.client),
      "does not invoke the configured StagePay contract",
    );
  });

  it("rejects a transaction that calls the wrong function", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    const wrongFunction = buildCreateAgreementTransaction({
      functionName: "accept_agreement",
    });
    const wrongHash = hashTransactionHex(wrongFunction);
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(wrongFunction, {
        transactionHash: wrongHash,
      }),
    );

    await expectVerificationError(
      verifyRecoveredCreateAgreement(wrongHash, asServer(server), FIXTURE_INPUT.client),
      "does not call create_agreement",
    );
  });

  it("rejects a transaction with more than one operation", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    const multiple = buildCreateAgreementTransaction({
      operations: [
        buildCreateAgreementOperation(),
        buildCreateAgreementOperation(),
      ],
    });
    const multipleHash = hashTransactionHex(multiple);
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(multiple, {
        transactionHash: multipleHash,
      }),
    );

    await expectVerificationError(
      verifyRecoveredCreateAgreement(multipleHash, asServer(server), FIXTURE_INPUT.client),
      "exactly one operation",
    );
  });

  it("rejects invalid create_agreement arguments and malformed ScVals", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });

    const cases: Array<{
      name: string;
      args?: BuildCreateAgreementOptions["args"];
      message: string;
    }> = [
      {
        name: "too few arguments",
        args: [fixtureAddress(FIXTURE_INPUT.client)],
        message: "exactly five arguments",
      },
      {
        name: "client is not an address",
        args: [fixtureU64("1"), ...validArgs().slice(1)],
        message: "client must be an address ScVal",
      },
      {
        name: "total amount is not i128",
        args: [...validArgs().slice(0, 3), fixtureU64("1000"), validArgs()[4]],
        message: "totalAmount must be an i128 ScVal",
      },
      {
        name: "milestones are not a vector",
        args: [...validArgs().slice(0, 4), fixtureStruct({})],
        message: "milestones must be a vector ScVal",
      },
      {
        name: "milestone has unexpected field",
        args: [
          ...validArgs().slice(0, 4),
          milestoneVectorWith({ extra: fixtureU64("1") }),
        ],
        message: 'unexpected field "extra"',
      },
      {
        name: "milestone deadline is wrong type",
        args: [
          ...validArgs().slice(0, 4),
          milestoneVectorWith({ deadline: fixtureU32(1) }),
        ],
        message: "deadline must be a u64 ScVal",
      },
      {
        name: "milestone sum mismatch",
        args: [
          ...validArgs().slice(0, 3),
          fixtureI128("2000"),
          validArgs()[4],
        ],
        message: "milestone amounts do not equal totalAmount",
      },
    ];

    for (const testCase of cases) {
      const transaction = buildCreateAgreementTransaction({
        args: testCase.args,
      });
      const hash = hashTransactionHex(transaction);
      server.getTransaction.mockResolvedValueOnce(
        buildGetTransactionResponse(transaction, { transactionHash: hash }),
      );
      await expectVerificationError(
        verifyRecoveredCreateAgreement(hash, asServer(server), FIXTURE_INPUT.client),
        testCase.message,
      );
    }
  });

  it("rejects a transaction or operation source that does not match the client argument", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });

    const wrongSource = buildCreateAgreementTransaction({
      source: FIXTURE_FREELANCER,
    });
    const wrongSourceHash = hashTransactionHex(wrongSource);
    server.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(wrongSource, {
        transactionHash: wrongSourceHash,
      }),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(wrongSourceHash, asServer(server), FIXTURE_INPUT.client),
      "transaction source does not match the client",
    );

    const wrongOperationSource = buildCreateAgreementTransaction({
      operationSource: FIXTURE_FREELANCER,
    });
    const wrongOperationHash = hashTransactionHex(wrongOperationSource);
    server.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(wrongOperationSource, {
        transactionHash: wrongOperationHash,
      }),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        wrongOperationHash,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "operation source does not match the client",
    );
  });

  it("rejects a missing, non-u64 or malformed return value", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });

    const cases: Array<{
      returnValue: xdr.ScVal | null;
      message: string;
    }> = [
      {
        returnValue: null,
        message: "did not return an agreement ID as a u64",
      },
      {
        returnValue: fixtureU32(7),
        message: "did not return an agreement ID as a u64",
      },
      {
        returnValue: fixtureAddress(FIXTURE_INPUT.client),
        message: "did not return an agreement ID as a u64",
      },
    ];
    for (const testCase of cases) {
      server.getTransaction.mockResolvedValueOnce(
        buildGetTransactionResponse(FIXTURE_TRANSACTION, {
          transactionHash: FIXTURE_TRANSACTION_HASH,
          returnValue: testCase.returnValue,
        }),
      );
      await expectVerificationError(
        verifyRecoveredCreateAgreement(
          FIXTURE_TRANSACTION_HASH,
          asServer(server), FIXTURE_INPUT.client,
        ),
        testCase.message,
      );
    }

    server.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, {
        transactionHash: FIXTURE_TRANSACTION_HASH,
        resultXdr: buildTransactionResult("FAILED"),
      }),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "not a successful transaction result",
    );
  });

  it("rejects a missing agreement and mismatched agreement or milestone fields", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(FIXTURE_TRANSACTION),
    );

    server.simulateTransaction.mockResolvedValueOnce({
      id: "sim-not-found",
      latestLedger: 900,
      events: [],
      error: "HostError: Error(Contract, #21)",
    });
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "was not found on-chain",
    );

    server.simulateTransaction.mockReset();
    server.simulateTransaction.mockResolvedValueOnce(
      buildSimulationResponse(
        buildAgreementScVal(FIXTURE_INPUT, "7", {
          client: fixtureAddress(FIXTURE_FREELANCER),
        }),
      ),
    );
    server.simulateTransaction.mockResolvedValueOnce(
      buildSimulationResponse(buildMilestonesScVal()),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "does not match the recovered transaction",
    );

    server.simulateTransaction.mockReset();
    server.simulateTransaction.mockResolvedValueOnce(
      buildSimulationResponse(
        buildAgreementScVal(FIXTURE_INPUT, "7", {
          resolver: fixtureAddress(FIXTURE_FREELANCER),
        }),
      ),
    );
    server.simulateTransaction.mockResolvedValueOnce(
      buildSimulationResponse(buildMilestonesScVal()),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "does not match the recovered transaction",
    );

    server.simulateTransaction.mockReset();
    server.simulateTransaction.mockResolvedValueOnce(
      buildSimulationResponse(buildAgreementScVal()),
    );
    server.simulateTransaction.mockResolvedValueOnce(
      buildSimulationResponse(
        buildMilestonesScVal({
          ...FIXTURE_INPUT,
          milestones: [
            { ...FIXTURE_INPUT.milestones[0], amount: "2000" },
          ],
        }),
      ),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "milestone 0 does not match",
    );

    server.simulateTransaction.mockReset();
    server.simulateTransaction.mockResolvedValueOnce({
      id: "sim-milestones-not-found",
      latestLedger: 900,
      events: [],
      error: "HostError: Error(Contract, #21)",
    });
    server.simulateTransaction.mockResolvedValueOnce({
      id: "sim-milestones-not-found",
      latestLedger: 900,
      events: [],
      error: "HostError: Error(Contract, #21)",
    });
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "was not found on-chain",
    );
  });

  it("marks a verified failed transaction as failed and rejects an unrelated failed transaction", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    server.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, {
        status: "FAILED",
        transactionHash: FIXTURE_TRANSACTION_HASH,
      }),
    );

    const failed = await verifyRecoveredCreateAgreement(
      FIXTURE_TRANSACTION_HASH,
      asServer(server), FIXTURE_INPUT.client,
    );
    expect(failed).toEqual({
      status: "failed",
      hash: FIXTURE_TRANSACTION_HASH,
      ledger: 900,
      resultCode: "txFailed",
      message: "The transaction failed on-chain.",
    });

    const unrelated = buildCreateAgreementTransaction({
      contractId: FIXTURE_XLM_SAC_ID,
    });
    server.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(unrelated, {
        status: "FAILED",
        transactionHash: FIXTURE_TRANSACTION_HASH,
      }),
    );
    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "does not match the requested transaction hash",
    );
  });

  it("rejects a FAILED status whose result reports success", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, {
        status: "FAILED",
        transactionHash: FIXTURE_TRANSACTION_HASH,
        resultXdr: buildTransactionResult("SUCCESS"),
      }),
    );

    await expectVerificationError(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
      "result reports success",
    );
  });

  it("keeps NOT_FOUND as pending without verifying an agreement", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    server.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, {
        status: "NOT_FOUND",
      }),
    );

    const result = await verifyRecoveredCreateAgreement(
      FIXTURE_TRANSACTION_HASH,
      asServer(server), FIXTURE_INPUT.client,
    );
    expect(result.status).toBe("pending");
    expect(server.simulateTransaction).not.toHaveBeenCalled();
  });

  it("wraps RPC failures using ContractTransactionError without marking a failure", async () => {
    const server = makeServer();
    server.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
    server.getTransaction.mockRejectedValue(new Error("rpc unavailable"));

    await expect(
      verifyRecoveredCreateAgreement(
        FIXTURE_TRANSACTION_HASH,
        asServer(server), FIXTURE_INPUT.client,
      ),
    ).rejects.toBeInstanceOf(ContractTransactionError);
  });
});
