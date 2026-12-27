// @vitest-environment node

import {
  Account,
  Contract,
  Keypair,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { freighterSignTransactionMock } = vi.hoisted(() => ({
  freighterSignTransactionMock: vi.fn(),
}));

vi.mock("@stellar/varial-sdk", () => ({
  signTransaction: freighterSignTransactionMock,
}));

import {
  ContractTransactionError,
  pollTransactionStatus,
  submitContractCall,
  type FreighterSignTransaction,
  type SubmitContractCallOptions,
} from "./transactions";

const TEST_CONTRACT_ID =
  "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const TEST_SAC_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const TEST_RPC_URL = "https://soroban-testnet.stellar.org";
const TEST_PASSPHRASE = "Test SDF Network ; September 2015";
const OTHER_PASSPHRASE = "Public Global Stellar Network ; September 2015";
const SIGNER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const SIGNER_KEYPAIR = Keypair.random();

type FakeServer = {
  getAccount: ReturnType<typeof vi.fn>;
  simulateTransaction: ReturnType<typeof vi.fn>;
  prepareTransaction: ReturnType<typeof vi.fn>;
  sendTransaction: ReturnType<typeof vi.fn>;
  getTransaction: ReturnType<typeof vi.fn>;
};

function makeFakeServer(): FakeServer {
  return {
    getAccount: vi.fn(),
    simulateTransaction: vi.fn(),
    prepareTransaction: vi.fn(),
    sendTransaction: vi.fn(),
    getTransaction: vi.fn(),
  };
}

function asServer(fake: FakeServer): rpc.Server {
  return fake as unknown as rpc.Server;
}

function toHex(hash: Uint8Array): string {
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/** Build a real SDK v17 TransactionResult and round-trip it through XDR. */
function makeResultXdr(
  result: xdr.TransactionResultResult,
): xdr.TransactionResult {
  const value = new xdr.TransactionResult({
    feeCharged: BigInt(100),
    result,
    ext: xdr.TransactionResultExt.v0(),
  });
  return xdr.TransactionResult.fromXdr(value.toXdr("base64"), "base64");
}

function mockSendStatus(fake: FakeServer, status: "DUPLICATE") {
  fake.sendTransaction.mockImplementation(async (tx: Transaction) => ({
    status,
    hash: toHex(tx.hash()),
    latestLedger: 500,
    latestLedgerCloseTime: 1,
  }));
}

function makeSignedXdr(unsignedXdr: string): string {
  const transaction = TransactionBuilder.fromXDR(
    unsignedXdr,
    TEST_PASSPHRASE,
  ) as Transaction;
  transaction.sign(SIGNER_KEYPAIR);
  return transaction.toXdr();
}

function makeSigner(): ReturnType<typeof vi.fn> {
  return vi.fn(async (unsignedXdr: string) => ({
    signedTxXdr: makeSignedXdr(unsignedXdr),
    signerAddress: SIGNER,
  }));
}

function makeClock() {
  let current = 0;
  const sleep = vi.fn(async (ms: number) => {
    current += ms;
  });
  return {
    now: () => current,
    sleep,
  };
}

type TestHarness = {
  fake: FakeServer;
  server: rpc.Server;
  signer: ReturnType<typeof vi.fn>;
  clock: ReturnType<typeof makeClock>;
  options: SubmitContractCallOptions;
};

function makeHarness(): TestHarness {
  const fake = makeFakeServer();
  const clock = makeClock();
  const signer = makeSigner();

  fake.getAccount.mockResolvedValue(new Account(SIGNER, "1"));
  fake.simulateTransaction.mockResolvedValue({
    id: "sim-1",
    latestLedger: 500,
    events: [],
    minResourceFee: "100",
    result: {
      auth: [],
      retval: nativeToScVal(1, { type: "u64" }),
    },
  });
  fake.prepareTransaction.mockImplementation(async (tx: Transaction) => tx);
  fake.sendTransaction.mockImplementation(async (tx: Transaction) => ({
    status: "PENDING",
    hash: toHex(tx.hash()),
    latestLedger: 500,
    latestLedgerCloseTime: 1,
  }));
  fake.getTransaction.mockResolvedValue({
    status: "SUCCESS",
    txHash: "tx-hash",
    ledger: 501,
    latestLedger: 502,
    latestLedgerCloseTime: 2,
    oldestLedger: 1,
    oldestLedgerCloseTime: 1,
    returnValue: nativeToScVal(7, { type: "u64" }),
  });

  const options: SubmitContractCallOptions = {
    functionName: "approve_milestone",
    args: [
      nativeToScVal(1, { type: "u64" }),
      nativeToScVal(0, { type: "u32" }),
    ],
    wallet: { address: SIGNER, networkPassphrase: TEST_PASSPHRASE },
    server: asServer(fake),
    signTransaction: signer as unknown as FreighterSignTransaction,
    pollTimeoutMs: 1_000,
    pollIntervalMs: 200,
    now: clock.now,
    sleep: clock.sleep,
  };

  return { fake, server: asServer(fake), signer, clock, options };
}

async function catchTransactionError(
  promise: Promise<unknown>,
): Promise<ContractTransactionError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ContractTransactionError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected the call to throw a ContractTransactionError.");
}

describe("contract transaction service", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", TEST_CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", TEST_RPC_URL);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", TEST_PASSPHRASE);
    vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", TEST_SAC_ID);
    freighterSignTransactionMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("builds with the configured contract and network, simulates, prepares, signs and confirms", async () => {
    const { fake, options } = makeHarness();

    const result = await submitContractCall(options);
    const sent = fake.sendTransaction.mock.calls[0]?.[0] as
      | Transaction
      | undefined;
    const hash = sent ? toHex(sent.hash()) : undefined;

    expect(result).toEqual({
      status: "confirmed",
      hash,
      ledger: 501,
      returnValue: BigInt(7),
    });

    expect(fake.getAccount).toHaveBeenCalledWith(SIGNER);
    expect(fake.simulateTransaction).toHaveBeenCalledTimes(1);
    expect(fake.prepareTransaction).toHaveBeenCalledTimes(1);
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
    expect(fake.getTransaction).toHaveBeenCalledTimes(1);

    const built = fake.simulateTransaction.mock.calls[0][0] as Transaction;
    expect(built.networkPassphrase).toBe(TEST_PASSPHRASE);
    expect(built.operations).toHaveLength(1);
    const envelope = built.toEnvelope();
    if (envelope.type !== "envelopeTypeTx") {
      throw new Error("Expected a v1 transaction envelope.");
    }
    const body = envelope.v1.tx.operations[0].body;
    if (body.type !== "invokeHostFunction") {
      throw new Error("Expected an invoke host function operation.");
    }
    const hostFunction = body.invokeHostFunctionOp.hostFunction;
    if (hostFunction.type !== "hostFunctionTypeInvokeContract") {
      throw new Error("Expected an invoke contract host function.");
    }
    const contractAddress = hostFunction.invokeContract.contractAddress;
    if (contractAddress.type !== "scAddressTypeContract") {
      throw new Error("Expected a contract address.");
    }
    expect(
      StrKey.encodeContract(contractAddress.contractId.toXdr("raw")),
    ).toBe(TEST_CONTRACT_ID);

    const signerCall = options.signTransaction as unknown as ReturnType<
      typeof vi.fn
    >;
    expect(signerCall).toHaveBeenCalledTimes(1);
    expect(signerCall.mock.calls[0][1]).toEqual({
      networkPassphrase: TEST_PASSPHRASE,
      address: SIGNER,
    });

    const signed = fake.sendTransaction.mock.calls[0][0] as Transaction;
    expect(toHex(signed.hash())).toBe(hash);
    expect(fake.getTransaction).toHaveBeenCalledWith(hash);
  });

  it("uses the installed Freighter signTransaction API when no signer is injected", async () => {
    const { fake, options } = makeHarness();
    freighterSignTransactionMock.mockImplementation(
      async (unsignedXdr: string) => ({
        signedTxXdr: makeSignedXdr(unsignedXdr),
        signerAddress: SIGNER,
      }),
    );

    const result = await submitContractCall({
      ...options,
      signTransaction: undefined,
    });

    expect(result.status).toBe("confirmed");
    expect(freighterSignTransactionMock).toHaveBeenCalledTimes(1);
    const [signedXdr, signerOptions] = freighterSignTransactionMock.mock.calls[0];
    expect(typeof signedXdr).toBe("string");
    expect(signerOptions).toEqual({
      networkPassphrase: TEST_PASSPHRASE,
      address: SIGNER,
    });
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("stops before submission when the user rejects the signing request", async () => {
    const { fake, signer, options } = makeHarness();
    signer.mockResolvedValue({
      signedTxXdr: "",
      signerAddress: "",
      error: { code: -4, message: "The user rejected this request." },
    });

    const error = await catchTransactionError(submitContractCall(options));

    expect(error.kind).toBe("user_rejected");
    expect(error.message).toContain("No transaction was submitted");
    expect(fake.sendTransaction).not.toHaveBeenCalled();
    expect(fake.getTransaction).not.toHaveBeenCalled();
  });

  it("classifies a thrown user-rejection message as user rejection", async () => {
    const { fake, signer, options } = makeHarness();
    signer.mockRejectedValue(new Error("User declined access"));

    const error = await catchTransactionError(submitContractCall(options));

    expect(error.kind).toBe("user_rejected");
    expect(fake.sendTransaction).not.toHaveBeenCalled();
  });

  it("reports wallet signing errors and submits nothing", async () => {
    const { fake, signer, options } = makeHarness();
    signer.mockResolvedValue({
      signedTxXdr: "",
      signerAddress: "",
      error: { code: -1, message: "Wallet is locked." },
    });

    const error = await catchTransactionError(submitContractCall(options));

    expect(error.kind).toBe("wallet");
    expect(error.message).toBe("Wallet is locked.");
    expect(fake.sendTransaction).not.toHaveBeenCalled();
  });

  it("rejects a signed transaction from a different account", async () => {
    const { fake, signer, options } = makeHarness();
    const otherAddress = Keypair.random().publicKey();
    signer.mockImplementation(async (unsignedXdr: string) => ({
      signedTxXdr: makeSignedXdr(unsignedXdr),
      signerAddress: otherAddress,
    }));

    const error = await catchTransactionError(submitContractCall(options));

    expect(error.kind).toBe("wallet");
    expect(fake.sendTransaction).not.toHaveBeenCalled();
  });

  it("rejects malformed signed XDR and mismatched envelopes", async () => {
    const { fake, signer, options } = makeHarness();
    signer.mockResolvedValueOnce({
      signedTxXdr: "not-a-transaction",
      signerAddress: SIGNER,
    });

    const malformed = await catchTransactionError(submitContractCall(options));
    expect(malformed.kind).toBe("wallet");

    signer.mockImplementationOnce(async () => {
      const other = new TransactionBuilder(new Account(SIGNER, "1"), {
        fee: "100",
        networkPassphrase: TEST_PASSPHRASE,
      })
        .addOperation(
          new Contract(TEST_CONTRACT_ID).call(
            "get_agreement",
            nativeToScVal(2, { type: "u64" }),
          ),
        )
        .setTimeout(120)
        .build();
      if (!(other instanceof Transaction)) {
        throw new Error("Expected a Transaction.");
      }
      other.sign(SIGNER_KEYPAIR);
      return { signedTxXdr: other.toXdr(), signerAddress: SIGNER };
    });

    const mismatched = await catchTransactionError(submitContractCall(options));
    expect(mismatched.kind).toBe("wallet");
    expect(fake.sendTransaction).not.toHaveBeenCalled();
  });

  it("surfaces simulation errors with the contract error code before preparing", async () => {
    const { fake, options } = makeHarness();
    fake.simulateTransaction.mockResolvedValue({
      id: "sim-1",
      latestLedger: 500,
      events: [],
      error: "Host function failed: Error(Contract, #2)",
    });

    const error = await catchTransactionError(submitContractCall(options));

    expect(error.kind).toBe("simulation");
    expect(error.contractErrorCode).toBe(2);
    expect(error.message).toContain("Error(Contract, #2)");
    expect(fake.prepareTransaction).not.toHaveBeenCalled();
    expect(options.signTransaction).not.toHaveBeenCalled();
    expect(fake.sendTransaction).not.toHaveBeenCalled();
  });

  it("reports RPC failures clearly at each network step", async () => {
    const accountFailure = makeHarness();
    accountFailure.fake.getAccount.mockRejectedValue(new Error("offline"));
    const accountError = await catchTransactionError(
      submitContractCall(accountFailure.options),
    );
    expect(accountError.kind).toBe("rpc");
    expect(accountFailure.fake.simulateTransaction).not.toHaveBeenCalled();

    const simulationFailure = makeHarness();
    simulationFailure.fake.simulateTransaction.mockRejectedValue(
      new Error("connection refused"),
    );
    const simulationError = await catchTransactionError(
      submitContractCall(simulationFailure.options),
    );
    expect(simulationError.kind).toBe("rpc");

    const sendFailure = makeHarness();
    sendFailure.fake.sendTransaction.mockRejectedValue(new Error("timeout"));
    const sendError = await catchTransactionError(
      submitContractCall(sendFailure.options),
    );
    expect(sendError.kind).toBe("rpc");
    expect(sendError.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(sendError.message).toContain("may or may not have been submitted");
    expect(sendFailure.fake.sendTransaction).toHaveBeenCalledTimes(1);

    const pollFailure = makeHarness();
    pollFailure.fake.getTransaction.mockRejectedValue(new Error("rpc down"));
    const pollError = await catchTransactionError(
      submitContractCall(pollFailure.options),
    );
    expect(pollError.kind).toBe("rpc");
    expect(pollError.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(pollFailure.fake.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("treats ERROR and TRY_AGAIN_LATER submissions as failures and never retries", async () => {
    for (const status of ["ERROR", "TRY_AGAIN_LATER"] as const) {
      const { fake, options } = makeHarness();
      fake.sendTransaction.mockImplementation(async (tx: Transaction) => ({
        status,
        hash: toHex(tx.hash()),
        latestLedger: 500,
        latestLedgerCloseTime: 1,
        errorResult: makeResultXdr(xdr.TransactionResultResult.txBadSeq()),
      }));

      const error = await catchTransactionError(submitContractCall(options));

      expect(error.kind).toBe("not_submitted");
      expect(error.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
      expect(fake.getTransaction).not.toHaveBeenCalled();
      if (status === "ERROR") {
        expect(error.resultCode).toBe("txBadSeq");
      }
    }
  });

  it("polls pending transactions until they confirm", async () => {
    const { fake, options } = makeHarness();
    fake.getTransaction
      .mockResolvedValueOnce({ status: "NOT_FOUND" })
      .mockResolvedValueOnce({ status: "NOT_FOUND" })
      .mockResolvedValueOnce({
        status: "SUCCESS",
        ledger: 503,
        returnValue: nativeToScVal(9, { type: "u64" }),
      });

    const result = await submitContractCall(options);

    expect(result).toEqual({
      status: "confirmed",
      hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      ledger: 503,
      returnValue: BigInt(9),
    });
    expect(fake.getTransaction).toHaveBeenCalledTimes(3);
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
    expect((options.sleep as ReturnType<typeof vi.fn>).mock.calls).toEqual([
      [200],
      [200],
    ]);
  });

  it("returns failed for an on-chain failure with no new submission", async () => {
    const { fake, options } = makeHarness();
    fake.getTransaction.mockResolvedValue({
      status: "FAILED",
      ledger: 505,
      resultXdr: makeResultXdr(xdr.TransactionResultResult.txFailed([])),
    });

    const result = await submitContractCall(options);
    const hash = toHex(
      (fake.sendTransaction.mock.calls[0][0] as Transaction).hash(),
    );

    expect(result).toEqual({
      status: "failed",
      hash,
      ledger: 505,
      resultCode: "txFailed",
      message: "The transaction failed on-chain.",
    });
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("handles a real SDK v17 txSuccess result on a confirmed transaction", async () => {
    const { fake, options } = makeHarness();
    fake.getTransaction.mockResolvedValue({
      status: "SUCCESS",
      ledger: 507,
      resultXdr: makeResultXdr(xdr.TransactionResultResult.txSuccess([])),
      returnValue: nativeToScVal(11, { type: "u64" }),
    });

    const result = await submitContractCall(options);
    const hash = toHex(
      (fake.sendTransaction.mock.calls[0][0] as Transaction).hash(),
    );

    expect(result).toEqual({
      status: "confirmed",
      hash,
      ledger: 507,
      returnValue: BigInt(11),
    });
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("returns a null result code for missing or unexpected result XDR", async () => {
    for (const resultXdr of [undefined, null, "unexpected", {}]) {
      const { fake, options } = makeHarness();
      fake.getTransaction.mockResolvedValue({
        status: "FAILED",
        ledger: 505,
        resultXdr,
      });

      const result = await submitContractCall(options);

      expect(result).toMatchObject({
        status: "failed",
        ledger: 505,
        resultCode: null,
      });
      expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
    }
  });

  it("polls the same hash after DUPLICATE and returns confirmed on success", async () => {
    const { fake, options } = makeHarness();
    mockSendStatus(fake, "DUPLICATE");
    fake.getTransaction
      .mockResolvedValueOnce({ status: "NOT_FOUND" })
      .mockResolvedValueOnce({
        status: "SUCCESS",
        ledger: 509,
        resultXdr: makeResultXdr(xdr.TransactionResultResult.txSuccess([])),
        returnValue: nativeToScVal(13, { type: "u64" }),
      });

    const result = await submitContractCall(options);
    const hash = toHex(
      (fake.sendTransaction.mock.calls[0][0] as Transaction).hash(),
    );

    expect(result).toEqual({
      status: "confirmed",
      hash,
      ledger: 509,
      returnValue: BigInt(13),
    });
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
    expect(fake.getTransaction).toHaveBeenCalledTimes(2);
    expect(fake.getTransaction).toHaveBeenNthCalledWith(1, hash);
    expect(fake.getTransaction).toHaveBeenNthCalledWith(2, hash);
  });

  it("polls the same hash after DUPLICATE and returns failed on-chain", async () => {
    const { fake, options } = makeHarness();
    mockSendStatus(fake, "DUPLICATE");
    fake.getTransaction.mockResolvedValue({
      status: "FAILED",
      ledger: 510,
      resultXdr: makeResultXdr(xdr.TransactionResultResult.txFailed([])),
    });

    const result = await submitContractCall(options);
    const hash = toHex(
      (fake.sendTransaction.mock.calls[0][0] as Transaction).hash(),
    );

    expect(result).toEqual({
      status: "failed",
      hash,
      ledger: 510,
      resultCode: "txFailed",
      message: "The transaction failed on-chain.",
    });
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
    expect(fake.getTransaction).toHaveBeenCalledWith(hash);
  });

  it("polls the same hash after DUPLICATE and returns pending on timeout", async () => {
    const { fake, options } = makeHarness();
    mockSendStatus(fake, "DUPLICATE");
    fake.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });

    const result = await submitContractCall(options);
    const hash = toHex(
      (fake.sendTransaction.mock.calls[0][0] as Transaction).hash(),
    );

    expect(result.status).toBe("pending");
    if (result.status === "pending") {
      expect(result.hash).toBe(hash);
      expect(result.message).toContain("may still confirm");
    }
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
    expect(fake.getTransaction).toHaveBeenCalledTimes(6);
    for (const call of fake.getTransaction.mock.calls) {
      expect(call[0]).toBe(hash);
    }
  });

  it("reports an unknown outcome when polling after DUPLICATE fails", async () => {
    const { fake, options } = makeHarness();
    mockSendStatus(fake, "DUPLICATE");
    fake.getTransaction.mockRejectedValue(new Error("rpc down"));

    const error = await catchTransactionError(submitContractCall(options));
    const hash = toHex(
      (fake.sendTransaction.mock.calls[0][0] as Transaction).hash(),
    );

    expect(error.kind).toBe("rpc");
    expect(error.hash).toBe(hash);
    expect(error.message).toContain("outcome is unknown");
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
    expect(fake.getTransaction).toHaveBeenCalledWith(hash);
  });

  it("returns pending on polling timeout without treating it as failure", async () => {
    const { fake, options } = makeHarness();
    fake.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });

    const result = await submitContractCall(options);

    expect(result.status).toBe("pending");
    if (result.status === "pending") {
      expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(result.message).toContain("may still confirm");
    }
    expect(fake.sendTransaction).toHaveBeenCalledTimes(1);
    // timeout 1000ms, interval 200ms, so at most 6 polls.
    expect(fake.getTransaction).toHaveBeenCalledTimes(6);
  });

  it("bounds polling even when the clock does not advance", async () => {
    const fake = makeFakeServer();
    fake.getTransaction.mockResolvedValue({ status: "NOT_FOUND" });

    const result = await pollTransactionStatus("a".repeat(64), asServer(fake), {
      timeoutMs: 1_000,
      intervalMs: 200,
      now: () => 0,
      sleep: vi.fn(async () => {}),
    });

    expect(result.status).toBe("pending");
    expect(fake.getTransaction).toHaveBeenCalledTimes(6);
  });

  it("rejects a wallet on the wrong network before any RPC call", async () => {
    const { fake, options } = makeHarness();

    const error = await catchTransactionError(
      submitContractCall({
        ...options,
        wallet: { address: SIGNER, networkPassphrase: OTHER_PASSPHRASE },
      }),
    );

    expect(error.kind).toBe("config");
    expect(fake.getAccount).not.toHaveBeenCalled();
    expect(fake.simulateTransaction).not.toHaveBeenCalled();
    expect(options.signTransaction).not.toHaveBeenCalled();
  });

  it("rejects an invalid signer address and invalid inputs before any RPC call", async () => {
    const { fake, options } = makeHarness();

    const badAddress = await catchTransactionError(
      submitContractCall({
        ...options,
        wallet: { address: "not-an-address", networkPassphrase: TEST_PASSPHRASE },
      }),
    );
    expect(badAddress.kind).toBe("config");

    const badFunction = await catchTransactionError(
      submitContractCall({ ...options, functionName: "   " }),
    );
    expect(badFunction.kind).toBe("config");

    const badArgs = await catchTransactionError(
      submitContractCall({
        ...options,
        args: ["not-an-scval" as unknown as xdr.ScVal],
      }),
    );
    expect(badArgs.kind).toBe("config");

    expect(fake.getAccount).not.toHaveBeenCalled();
    expect(fake.simulateTransaction).not.toHaveBeenCalled();
  });
});
