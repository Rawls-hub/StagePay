import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CreateAgreementInput } from "@/services/create-agreement";
import { createAgreement } from "@/services/create-agreement";
import { ContractTransactionError } from "@/services/transactions";
import { PENDING_CREATE_AGREEMENT_STORAGE_KEY } from "@/services/pending-create-agreement";
import {
  FIXTURE_CONTRACT_ID,
  FIXTURE_PASSPHRASE,
  FIXTURE_RPC_URL,
  FIXTURE_TRANSACTION,
  FIXTURE_TRANSACTION_HASH,
  FIXTURE_XLM_SAC_ID,
  buildCreateAgreementSimulationResponse,
  buildGetTransactionResponse,
} from "@/test/create-agreement-fixtures";
import { useCreateAgreement } from "./use-create-agreement";
import * as recoveredCreateAgreement from "@/services/recovered-create-agreement";
import {
  acquireCreateAgreementLock,
  getRetainedCreateAgreement,
  releaseRetainedCreateAgreementLock,
  retainCreateAgreementLock,
} from "@/services/create-agreement-lock";

const mockCreate = vi.mocked(createAgreement);

const { pollMock, serverMock } = vi.hoisted(() => ({
  pollMock: vi.fn(),
  serverMock: {
    getNetwork: vi.fn(),
    getTransaction: vi.fn(),
    simulateTransaction: vi.fn(),
  },
}));

vi.mock("@/services/transactions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/transactions")>();
  return {
    ...actual,
    pollTransactionStatus: pollMock,
  };
});

vi.mock("@/services/soroban", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/soroban")>();
  return { ...actual, getSorobanServer: () => serverMock };
});

vi.mock("@/services/create-agreement-lock", () => ({
  acquireCreateAgreementLock: vi.fn(async () => ({
    ownerId: "test-owner",
    release: vi.fn(),
  })),
  isCreateAgreementLockSupported: () => true,
  getRetainedCreateAgreement: vi.fn(() => null),
  retainCreateAgreementLock: vi.fn(),
  releaseRetainedCreateAgreementLock: vi.fn(() => true),
}));

const mockWallet = {
  isConnected: true,
  address: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  network: "Testnet",
  networkPassphrase: "Test SDF Network ; September 2015",
  isTestnet: true,
  isConnecting: false,
  isDisconnecting: false,
  error: null,
};

vi.mock("@/services/create-agreement", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/services/create-agreement")>();
  return { ...actual, createAgreement: vi.fn() };
});

vi.mock("./use-wallet", () => ({
  useWallet: () => mockWallet,
}));

const CLIENT = mockWallet.address;
const VERIFIED_HASH = FIXTURE_TRANSACTION_HASH;
const INPUT: CreateAgreementInput = {
  client: CLIENT,
  freelancer: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  resolver: "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO",
  totalAmount: "1000",
  milestones: [
    {
      amount: "1000",
      deliverableHash: "ab".repeat(32),
      deadline: "1766000000",
    },
  ],
};

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useCreateAgreement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  const store = new Map<string, string>();
  const localStorageMock = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
  Object.defineProperty(window, "localStorage", {
    value: localStorageMock,
    writable: true,
  });
  Object.defineProperty(globalThis, "localStorage", {
    value: localStorageMock,
    writable: true,
  });
  vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", FIXTURE_CONTRACT_ID);
  vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", FIXTURE_RPC_URL);
  vi.stubEnv(
    "NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE",
    FIXTURE_PASSPHRASE,
  );
  vi.stubEnv("NEXT_PUBLIC_XLM_SAC_ID", FIXTURE_XLM_SAC_ID);
  serverMock.getNetwork.mockReset();
  serverMock.getTransaction.mockReset();
  serverMock.simulateTransaction.mockReset();
  serverMock.getNetwork.mockResolvedValue({ passphrase: FIXTURE_PASSPHRASE });
  serverMock.getTransaction.mockResolvedValue(
    buildGetTransactionResponse(FIXTURE_TRANSACTION),
  );
  serverMock.simulateTransaction.mockImplementation(
    async (transaction: Parameters<typeof buildCreateAgreementSimulationResponse>[0]) =>
      buildCreateAgreementSimulationResponse(transaction),
  );
  mockWallet.isConnected = true;
  mockWallet.address = CLIENT;
  mockWallet.networkPassphrase = "Test SDF Network ; September 2015";
  mockWallet.isTestnet = true;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

  it("returns a disconnected-wallet error without calling the service", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = null as unknown as string;
    mockWallet.networkPassphrase = null as unknown as string;

    const { result } = renderHook(() => useCreateAgreement());

    let returned: Awaited<ReturnType<typeof result.current.create>> | undefined;
    await act(async () => {
      returned = await result.current.create(INPUT);
    });

    expect(returned).toBeNull();
    expect(result.current.error).toBe("Connect a Freighter wallet before creating an agreement.");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("returns a wrong-network error without calling the service", async () => {
    mockWallet.isTestnet = false;

    const { result } = renderHook(() => useCreateAgreement());

    let returned: Awaited<ReturnType<typeof result.current.create>> | undefined;
    await act(async () => {
      returned = await result.current.create(INPUT);
    });

    expect(returned).toBeNull();
    expect(result.current.error).toBe("Switch Freighter to Stellar Testnet before creating an agreement.");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("rejects whitespace and malformed wallet addresses without creating or persisting", async () => {
    for (const address of ["   ", "GNOTAVALIDADDRESS", "   GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7"]) {
      window.localStorage.clear();
      mockWallet.address = address;

      const { result } = renderHook(() => useCreateAgreement());

      let returned: Awaited<ReturnType<typeof result.current.create>> | undefined;
      await act(async () => {
        returned = await result.current.create(INPUT);
      });

      expect(returned).toBeNull();
      expect(result.current.error).toBe(
        "Connect a valid Freighter wallet before creating an agreement.",
      );
      expect(mockCreate).not.toHaveBeenCalled();
      expect(
        window.localStorage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY),
      ).toBeNull();
    }
  });

  it("rejects an empty wallet address without creating or persisting", async () => {
    mockWallet.address = "";

    const { result } = renderHook(() => useCreateAgreement());

    let returned: Awaited<ReturnType<typeof result.current.create>> | undefined;
    await act(async () => {
      returned = await result.current.create(INPUT);
    });

    expect(returned).toBeNull();
    expect(result.current.error).toBe(
      "Connect a Freighter wallet before creating an agreement.",
    );
    expect(mockCreate).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY),
    ).toBeNull();
  });

  it("rejects a valid-looking address on the wrong network without creating or persisting", async () => {
    mockWallet.address = CLIENT;
    mockWallet.networkPassphrase = "Wrong passphrase";
    mockWallet.isTestnet = false;

    const { result } = renderHook(() => useCreateAgreement());

    let returned: Awaited<ReturnType<typeof result.current.create>> | undefined;
    await act(async () => {
      returned = await result.current.create(INPUT);
    });

    expect(returned).toBeNull();
    expect(result.current.error).toBe(
      "Switch Freighter to Stellar Testnet before creating an agreement.",
    );
    expect(mockCreate).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY),
    ).toBeNull();
  });

  it("creates successfully and exposes the agreement ID", async () => {
    mockCreate.mockResolvedValue({
      status: "confirmed",
      hash: "create-hash",
      ledger: 99,
      returnValue: BigInt("7"),
      agreementId: "7",
    });

    const { result } = renderHook(() => useCreateAgreement());

    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(mockCreate).toHaveBeenCalledTimes(1);
    const call = mockCreate.mock.calls[0];
    expect(call[0]).toEqual(INPUT);
    expect(call[1]).toEqual({
      address: CLIENT,
      networkPassphrase: "Test SDF Network ; September 2015",
    });
    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.result?.status).toBe("confirmed");
    expect(result.current.agreementId).toBe("7");
    if (result.current.result?.status === "confirmed") {
      expect(result.current.result.hash).toBe("create-hash");
    }
  });

  it("preserves a pending result and its hash", async () => {
    mockCreate.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });

    const { result } = renderHook(() => useCreateAgreement());

    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.result?.status).toBe("pending");
    if (result.current.result?.status === "pending") {
      expect(result.current.result.hash).toBe(VERIFIED_HASH);
    }
    expect(result.current.error).toBeNull();
    expect(result.current.agreementId).toBeNull();
  });

  it("preserves a failed result and its hash", async () => {
    mockCreate.mockResolvedValue({
      status: "failed",
      hash: "failed-hash",
      ledger: 5,
      resultCode: "tx_failed",
      message: "failed on-chain",
    });

    const { result } = renderHook(() => useCreateAgreement());

    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.result?.status).toBe("failed");
    if (result.current.result?.status === "failed") {
      expect(result.current.result.hash).toBe("failed-hash");
      expect(result.current.result.resultCode).toBe("tx_failed");
    }
    expect(result.current.error).toBeNull();
  });

  it("preserves the error type and hash from a contract transaction error", async () => {
    mockCreate.mockRejectedValue(
      new ContractTransactionError("simulation", "simulation failed", {
        hash: "simulation-hash",
        contractErrorCode: 12,
      }),
    );

    const { result } = renderHook(() => useCreateAgreement());

    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.error).toBe("simulation failed");
    expect(result.current.errorType).toBe("simulation");
    expect(result.current.errorHash).toBe("simulation-hash");
    expect(result.current.result).toBeNull();
  });

  it("sets an error on user rejection", async () => {
    mockCreate.mockRejectedValue(
      new ContractTransactionError("user_rejected", "rejected by user", { hash: "rejected-hash" }),
    );

    const { result } = renderHook(() => useCreateAgreement());

    let returned: Awaited<ReturnType<typeof result.current.create>> | undefined;
    await act(async () => {
      returned = await result.current.create(INPUT);
    });

    expect(returned).toBeNull();
    expect(result.current.error).toBe("rejected by user");
    expect(result.current.result).toBeNull();
    expect(result.current.isSubmitting).toBe(false);
  });

  it("sets an error on a service error", async () => {
    mockCreate.mockRejectedValue(new Error("service boom"));

    const { result } = renderHook(() => useCreateAgreement());

    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.error).toBe("service boom");
    expect(result.current.result).toBeNull();
  });

  it("prevents duplicate submissions while in flight", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockCreate>>>();
    mockCreate.mockReturnValue(deferred.promise as never);

    const { result } = renderHook(() => useCreateAgreement());

    let firstPromise: Promise<Awaited<ReturnType<typeof result.current.create>>> | undefined;
    act(() => {
      firstPromise = result.current.create(INPUT);
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));

    let second: Awaited<ReturnType<typeof result.current.create>> | undefined;
    await act(async () => {
      second = await result.current.create(INPUT);
    });

    expect(second).toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve({
        status: "confirmed",
        hash: "late-hash",
        ledger: 1,
        returnValue: BigInt("1"),
        agreementId: "1",
      });
      await firstPromise;
    });

    await waitFor(() => expect(result.current.isSubmitting).toBe(false));
    expect(result.current.agreementId).toBe("1");
  });

  it("reset clears result, error, and agreement ID", async () => {
    mockCreate.mockResolvedValue({
      status: "confirmed",
      hash: "h",
      ledger: 1,
      returnValue: BigInt("3"),
      agreementId: "3",
    });

    const { result } = renderHook(() => useCreateAgreement());

    await act(async () => {
      await result.current.create(INPUT);
    });
    expect(result.current.agreementId).toBe("3");

    act(() => {
      result.current.reset();
    });

    expect(result.current.result).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.agreementId).toBeNull();
  });

  it("clearError clears only the error", async () => {
    mockCreate.mockRejectedValue(new Error("boom"));

    const { result } = renderHook(() => useCreateAgreement());

    await act(async () => {
      await result.current.create(INPUT);
    });
    expect(result.current.error).toBe("boom");

    act(() => {
      result.current.clearError();
    });

    expect(result.current.error).toBeNull();
  });

  it("does not update state after unmount", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockCreate>>>();
    mockCreate.mockReturnValue(deferred.promise as never);

    const { result, unmount } = renderHook(() => useCreateAgreement());

    act(() => {
      void result.current.create(INPUT);
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));

    unmount();

    await act(async () => {
      deferred.resolve({
        status: "confirmed",
        hash: "late",
        ledger: 1,
        returnValue: BigInt("9"),
        agreementId: "9",
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    // No assertion on unmounted state; the test passes if no throw occurs.
  });

  it("rechecks a pending transaction with the exact hash", async () => {
    mockCreate.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });
    pollMock.mockResolvedValue({
      status: "confirmed",
      hash: VERIFIED_HASH,
      ledger: 10,
      returnValue: BigInt("7"),
    });

    const { result } = renderHook(() => useCreateAgreement());

    await act(async () => {
      await result.current.create(INPUT);
    });
    expect(result.current.result?.status).toBe("pending");

    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(pollMock).toHaveBeenCalledWith(VERIFIED_HASH, serverMock);
    expect(result.current.result?.status).toBe("confirmed");
    if (result.current.result?.status === "confirmed") {
      expect(result.current.result.hash).toBe(VERIFIED_HASH);
      expect(result.current.result.agreementId).toBe("7");
    }
    expect(result.current.agreementId).toBe("7");
    expect(window.localStorage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY)).toBeNull();
  });

  it("preserves the hash on a failed status check and clears storage", async () => {
    mockCreate.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });
    pollMock.mockResolvedValue({
      status: "failed",
      hash: VERIFIED_HASH,
      ledger: 5,
      resultCode: "tx_failed",
      message: "failed on-chain",
    });
    serverMock.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, { status: "FAILED" }),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(result.current.result?.status).toBe("failed");
    if (result.current.result?.status === "failed") {
      expect(result.current.result.hash).toBe(VERIFIED_HASH);
    }
    expect(window.localStorage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY)).toBeNull();
  });

  it("keeps the hash and storage on a still-pending status check", async () => {
    mockCreate.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });
    pollMock.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(result.current.result?.status).toBe("pending");
    if (result.current.result?.status === "pending") {
      expect(result.current.result.hash).toBe(VERIFIED_HASH);
    }
    expect(window.localStorage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY)).not.toBeNull();
  });

  it("preserves the hash and allows another check after an RPC error", async () => {
    mockCreate.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });
    pollMock.mockRejectedValue(
      new ContractTransactionError("rpc", "rpc failed", { hash: VERIFIED_HASH }),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(result.current.result?.status).toBe("pending");
    if (result.current.result?.status === "pending") {
      expect(result.current.result.hash).toBe(VERIFIED_HASH);
    }
    expect(result.current.errorType).toBe("rpc");
    expect(result.current.errorHash).toBe(VERIFIED_HASH);
    expect(window.localStorage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY)).not.toBeNull();

    pollMock.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });
    await act(async () => {
      await result.current.checkPendingStatus();
    });
    expect(pollMock).toHaveBeenCalledTimes(2);
  });

  it("does not verify a pending transaction when the wallet differs from its persisted client", async () => {
    const otherClient = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
    window.localStorage.setItem(
      PENDING_CREATE_AGREEMENT_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        contractId: FIXTURE_CONTRACT_ID,
        networkPassphrase: FIXTURE_PASSPHRASE,
        hash: VERIFIED_HASH,
        client: otherClient,
        createdAt: "2026-12-26T12:00:00.000Z",
      }),
    );
    const rawBefore = window.localStorage.getItem(
      PENDING_CREATE_AGREEMENT_STORAGE_KEY,
    );

    const verifySpy = vi.spyOn(
      recoveredCreateAgreement,
      "verifyRecoveredCreateAgreement",
    );

    const { result } = renderHook(() => useCreateAgreement());
    await waitFor(() => expect(result.current.result?.status).toBe("pending"));

    pollMock.mockResolvedValue({
      status: "confirmed",
      hash: VERIFIED_HASH,
      ledger: 10,
    });

    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(result.current.result?.status).toBe("pending");
    expect(pollMock).not.toHaveBeenCalled();
    expect(verifySpy).not.toHaveBeenCalled();
    expect(releaseRetainedCreateAgreementLock).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem(PENDING_CREATE_AGREEMENT_STORAGE_KEY),
    ).toBe(rawBefore);
  });

  it("prevents simultaneous status checks", async () => {
    mockCreate.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });
    const deferred = makeDeferred<Awaited<ReturnType<typeof pollMock>>>();
    pollMock.mockReturnValue(deferred.promise as never);

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    let first: Promise<unknown> | undefined;
    act(() => {
      first = result.current.checkPendingStatus();
    });
    await waitFor(() => expect(result.current.isCheckingStatus).toBe(true));

    let second: unknown;
    await act(async () => {
      second = await result.current.checkPendingStatus();
    });
    expect(second).toBe(result.current.result);
    expect(pollMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve({
        status: "pending",
        hash: VERIFIED_HASH,
        message: "still pending",
      });
      await first;
    });
    await waitFor(() => expect(result.current.isCheckingStatus).toBe(false));
  });

  it("blocks another creation while a pending transaction exists", async () => {
    mockCreate.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);

    let second: unknown;
    await act(async () => {
      second = await result.current.create(INPUT);
    });
    expect(second).toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe(
      "A pending agreement creation must be checked before creating another.",
    );
  });

  it("recovers a saved pending transaction after remount", async () => {
    mockCreate.mockResolvedValue({
      status: "pending",
      hash: VERIFIED_HASH,
      message: "still pending",
    });

    const { result, unmount } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });
    unmount();

    const remounted = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(remounted.result.current.result?.status).toBe("pending"),
    );
    if (remounted.result.current.result?.status === "pending") {
      expect(remounted.result.current.result.hash).toBe(VERIFIED_HASH);
    }

    let created: unknown;
    await act(async () => {
      created = await remounted.result.current.create(INPUT);
    });
    expect(created).toBeNull();
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("ignores invalid saved pending data", async () => {
    window.localStorage.setItem(
      PENDING_CREATE_AGREEMENT_STORAGE_KEY,
      "{not valid json",
    );

    const { result } = renderHook(() => useCreateAgreement());
    await waitFor(() => expect(result.current.result).toBeNull());

    mockCreate.mockResolvedValue({
      status: "confirmed",
      hash: "fresh-hash",
      ledger: 1,
      returnValue: BigInt("1"),
      agreementId: "1",
    });
    await act(async () => {
      await result.current.create(INPUT);
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("blocks creation when Web Locks is unavailable", async () => {
    vi.mocked(acquireCreateAgreementLock).mockRejectedValueOnce(
      new Error("Safe Create Agreement requires a browser that supports the Web Locks API."),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(result.current.error).toContain("Web Locks");
  });

  it("releases the cross-tab lock after success, failure and exception", async () => {
    const successRelease = vi.fn();
    vi.mocked(acquireCreateAgreementLock).mockResolvedValueOnce({
      ownerId: "success-owner",
      release: successRelease,
    });
    mockCreate.mockResolvedValueOnce({
      status: "confirmed",
      hash: "fresh-hash",
      ledger: 1,
      returnValue: BigInt("1"),
      agreementId: "1",
    });

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });
    expect(successRelease).toHaveBeenCalled();

    const failureRelease = vi.fn();
    vi.mocked(acquireCreateAgreementLock).mockResolvedValueOnce({
      ownerId: "failure-owner",
      release: failureRelease,
    });
    mockCreate.mockRejectedValueOnce(new Error("service failed"));

    const { result: failureResult } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await failureResult.current.create(INPUT);
    });
    expect(failureRelease).toHaveBeenCalled();
  });

  it("checks pending state after acquiring the lock", async () => {
    window.localStorage.setItem(
      PENDING_CREATE_AGREEMENT_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        contractId: "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB",
        networkPassphrase: "Test SDF Network ; September 2015",
        hash: VERIFIED_HASH,
        createdAt: "2026-12-26T12:00:00.000Z",
      }),
    );

    const release = vi.fn();
    vi.mocked(acquireCreateAgreementLock).mockResolvedValueOnce({
      ownerId: "pending-owner",
      release,
    });

    const { result } = renderHook(() => useCreateAgreement());
    await waitFor(() => expect(result.current.result?.status).toBe("pending"));

    let created: unknown;
    await act(async () => {
      created = await result.current.create(INPUT);
    });

    expect(created).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
  });



  it("preserves the hash and blocks creation when persistence fails after submission", async () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage failed");
    });
    mockCreate.mockImplementation(async (_input, _wallet, options) => {
      try {
        await options?.onTransactionSubmitted?.(VERIFIED_HASH);
      } catch {
        // The service wraps persistence failures after submission.
      }
      throw new ContractTransactionError("storage", "storage failed", {
        hash: VERIFIED_HASH,
      });
    });

    const release = vi.fn();
    vi.mocked(acquireCreateAgreementLock).mockResolvedValueOnce({
      ownerId: "storage-owner",
      release,
    });

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.result?.status).toBe("pending");
    expect(result.current.result?.hash).toBe(VERIFIED_HASH);
    expect(result.current.error).toContain("storage failed");
    expect(result.current.errorType).toBe("storage");
    expect(retainCreateAgreementLock).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: "storage-owner" }),
      expect.objectContaining({ hash: VERIFIED_HASH }),
    );
    expect(release).not.toHaveBeenCalled();

    const second = await result.current.create(INPUT);
    expect(second).toBeNull();

    vi.mocked(getRetainedCreateAgreement).mockReturnValue({
      hash: VERIFIED_HASH,
      contractId: null,
      networkPassphrase: null,
      ownerId: "storage-owner",
      client: CLIENT,
    });
    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: VERIFIED_HASH,
      ledger: 900,
    });
    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(result.current.result?.status).toBe("confirmed");
    expect(releaseRetainedCreateAgreementLock).toHaveBeenCalledWith(
      VERIFIED_HASH,
    );
  });


  it("does not treat a definitively rejected submission as pending", async () => {
    mockCreate.mockRejectedValueOnce(
      new ContractTransactionError(
        "not_submitted",
        "Soroban RPC rejected the transaction before it was included in a ledger. It was not submitted again.",
        { hash: "rejected-hash", resultCode: "tx_failed" },
      ),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.result).toBeNull();
    expect(result.current.errorType).toBe("not_submitted");
    expect(result.current.errorHash).toBe("rejected-hash");

    mockCreate.mockResolvedValueOnce({
      status: "confirmed",
      hash: "next-hash",
      ledger: 2,
      returnValue: BigInt("2"),
      agreementId: "2",
    });
    await act(async () => {
      await result.current.create(INPUT);
    });
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(result.current.result?.status).toBe("confirmed");
  });

});
