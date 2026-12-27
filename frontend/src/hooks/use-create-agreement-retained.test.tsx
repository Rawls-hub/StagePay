import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CreateAgreementInput } from "@/services/create-agreement";
import { createAgreement } from "@/services/create-agreement";
import { ContractTransactionError } from "@/services/transactions";
import {
  FIXTURE_CONTRACT_ID,
  FIXTURE_PASSPHRASE,
  FIXTURE_TRANSACTION,
  FIXTURE_TRANSACTION_HASH,
  FIXTURE_XLM_SAC_ID,
  buildCreateAgreementSimulationResponse,
  buildCreateAgreementTransaction,
  buildGetTransactionResponse,
  hashTransactionHex,
} from "@/test/create-agreement-fixtures";
import {
  __resetCreateAgreementLockForTests,
  acquireCreateAgreementLock,
  getRetainedCreateAgreement,
  releaseCreateAgreementLock,
  releaseRetainedCreateAgreementLock,
  retainCreateAgreementLock,
} from "@/services/create-agreement-lock";
import { useCreateAgreement } from "./use-create-agreement";
import * as createAgreementLock from "@/services/create-agreement-lock";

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

const CONTRACT_ID = FIXTURE_CONTRACT_ID;
const PASSPHRASE = FIXTURE_PASSPHRASE;
const RETAINED_HASH = FIXTURE_TRANSACTION_HASH;

const INPUT: CreateAgreementInput = {
  client: mockWallet.address,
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

type LockState = {
  held: boolean;
  finished: number;
};

function makeWebLocks() {
  const state: LockState = { held: false, finished: 0 };

  const request = vi.fn(
    async (
      name: string,
      callback: (
        lock: { name: string; mode: "exclusive" | "shared" } | null,
      ) => Promise<void>,
    ) => {
      const acquire = async (): Promise<void> => {
        if (state.held) {
          await new Promise<void>((resolve) => {
            const timer = setInterval(() => {
              if (!state.held) {
                clearInterval(timer);
                resolve();
              }
            }, 0);
          });
        }
        state.held = true;
        const callbackPromise = callback({ name, mode: "exclusive" });
        callbackPromise.finally(() => {
          state.held = false;
          state.finished += 1;
        });
        await callbackPromise;
      };
      return acquire();
    },
  );

  return { request, state };
}

let store: Map<string, string>;
let localStorageMock: {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear: () => void;
};
let locks: ReturnType<typeof makeWebLocks>;

async function retainAndMount(hash = RETAINED_HASH) {
  const handle = await acquireCreateAgreementLock();
  const releaseSpy = vi.fn();
  const originalRelease = handle.release;
  handle.release = () => {
    releaseSpy();
    originalRelease();
  };
  retainCreateAgreementLock(handle, {
    hash,
    contractId: CONTRACT_ID,
    networkPassphrase: PASSPHRASE,
    client: mockWallet.address,
  });
  const mounted = renderHook(() => useCreateAgreement());
  await waitFor(() =>
    expect(mounted.result.current.result?.status).toBe("pending"),
  );
  return { handle, releaseSpy, mounted };
}

describe("useCreateAgreement retained registry recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreate.mockReset();
    store = new Map<string, string>();
    localStorageMock = {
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
    locks = makeWebLocks();
    Object.defineProperty(navigator, "locks", {
      value: locks,
      configurable: true,
    });
    serverMock.getNetwork.mockReset();
    serverMock.getTransaction.mockReset();
    serverMock.simulateTransaction.mockReset();
    serverMock.getNetwork.mockResolvedValue({ passphrase: PASSPHRASE });
    serverMock.getTransaction.mockResolvedValue(
      buildGetTransactionResponse(FIXTURE_TRANSACTION),
    );
    serverMock.simulateTransaction.mockImplementation(
      async (transaction: Parameters<typeof buildCreateAgreementSimulationResponse>[0]) =>
        buildCreateAgreementSimulationResponse(transaction),
    );
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", "https://soroban-testnet.stellar.org");
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", PASSPHRASE);
    vi.stubEnv(
      "NEXT_PUBLIC_XLM_SAC_ID",
      "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    );
    mockWallet.isConnected = true;
    mockWallet.address =
      "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    mockWallet.networkPassphrase = PASSPHRASE;
    mockWallet.isTestnet = true;
  });

  afterEach(() => {
    __resetCreateAgreementLockForTests();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("retains the exact transaction metadata after persistence fails", async () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage failed");
    });
    mockCreate.mockImplementation(async (_input, _wallet, options) => {
      try {
        await options?.onTransactionSubmitted?.(RETAINED_HASH);
      } catch {
        // The service wraps persistence failures after submission.
      }
      throw new ContractTransactionError("storage", "storage failed", {
        hash: RETAINED_HASH,
      });
    });

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.result?.status).toBe("pending");
    expect(result.current.result?.hash).toBe(RETAINED_HASH);
    expect(result.current.errorType).toBe("storage");
    expect(getRetainedCreateAgreement()).toEqual(
      expect.objectContaining({
        hash: RETAINED_HASH,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        ownerId: expect.any(String),
      }),
    );
    expect(locks.state.held).toBe(true);
  });

  it("restores the exact pending hash and storage-error state after remount", async () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage failed");
    });
    mockCreate.mockImplementation(async (_input, _wallet, options) => {
      try {
        await options?.onTransactionSubmitted?.(RETAINED_HASH);
      } catch {
        // The service wraps persistence failures after submission.
      }
      throw new ContractTransactionError("storage", "storage failed", {
        hash: RETAINED_HASH,
      });
    });

    const first = renderHook(() => useCreateAgreement());
    await act(async () => {
      await first.result.current.create(INPUT);
    });
    const retainedBefore = getRetainedCreateAgreement();
    first.unmount();

    expect(getRetainedCreateAgreement()).toEqual(retainedBefore);
    expect(locks.state.held).toBe(true);
    expect(store.size).toBe(0);

    const second = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(second.result.current.result?.status).toBe("pending"),
    );

    expect(second.result.current.result?.status).toBe("pending");
    if (second.result.current.result?.status === "pending") {
      expect(second.result.current.result.hash).toBe(RETAINED_HASH);
    }
    expect(second.result.current.errorType).toBe("storage");
    expect(second.result.current.errorHash).toBe(RETAINED_HASH);
    expect(second.result.current.error).toContain("could not be saved");
    expect(store.size).toBe(0);
  });

  it("checks the retained hash after remount without creating again", async () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage failed");
    });
    mockCreate.mockImplementation(async (_input, _wallet, options) => {
      try {
        await options?.onTransactionSubmitted?.(RETAINED_HASH);
      } catch {
        // The service wraps persistence failures after submission.
      }
      throw new ContractTransactionError("storage", "storage failed", {
        hash: RETAINED_HASH,
      });
    });

    const first = renderHook(() => useCreateAgreement());
    await act(async () => {
      await first.result.current.create(INPUT);
    });
    first.unmount();
    mockCreate.mockClear();

    const second = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(second.result.current.result?.status).toBe("pending"),
    );
    pollMock.mockResolvedValueOnce({
      status: "pending",
      hash: RETAINED_HASH,
      message: "still pending",
    });

    await act(async () => {
      await second.result.current.checkPendingStatus();
    });

    expect(pollMock).toHaveBeenCalledWith(RETAINED_HASH, serverMock);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(getRetainedCreateAgreement()?.networkPassphrase).toBe(PASSPHRASE);
    expect(getRetainedCreateAgreement()?.contractId).toBe(CONTRACT_ID);
    expect(locks.state.held).toBe(true);
  });

  it("keeps the retained registry entry and lock when status stays pending", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    pollMock.mockResolvedValueOnce({
      status: "pending",
      hash: RETAINED_HASH,
      message: "still pending",
    });

    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(locks.state.held).toBe(true);
    expect(releaseSpy).not.toHaveBeenCalled();
  });

  it("keeps the retained registry entry and lock on an RPC error", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    pollMock.mockRejectedValueOnce(
      new ContractTransactionError("rpc", "rpc failed", {
        hash: RETAINED_HASH,
      }),
    );

    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(mounted.result.current.errorType).toBe("rpc");
    expect(locks.state.held).toBe(true);
    expect(releaseSpy).not.toHaveBeenCalled();
  });

  it("keeps the retained registry entry and lock on an unexpected exception", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    pollMock.mockRejectedValueOnce(new Error("unexpected status error"));

    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(locks.state.held).toBe(true);
    expect(releaseSpy).not.toHaveBeenCalled();
  });

  it("clears the registry, releases and clears storage exactly once on verified confirmed status", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    store.set(
      "stagepay:pending-create-agreement:v1",
      JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: RETAINED_HASH,
        client: mockWallet.address,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: RETAINED_HASH,
      ledger: 900,
    });

    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });
    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(mounted.result.current.result?.status).toBe("confirmed");
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(locks.state.held).toBe(false);
    expect(store.has("stagepay:pending-create-agreement:v1")).toBe(false);
  });

  it("clears the registry and releases exactly once on verified failed status", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    store.set(
      "stagepay:pending-create-agreement:v1",
      JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: RETAINED_HASH,
        client: mockWallet.address,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    pollMock.mockResolvedValueOnce({
      status: "failed",
      hash: RETAINED_HASH,
      ledger: 901,
      resultCode: "tx_failed",
      message: "failed on-chain",
    });
    serverMock.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, { status: "FAILED" }),
    );

    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });
    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(mounted.result.current.result?.status).toBe("failed");
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(locks.state.held).toBe(false);
    expect(store.has("stagepay:pending-create-agreement:v1")).toBe(false);
  });

  it("does not release the retained lock for a different owner or hash", async () => {
    const { releaseSpy, mounted } = await retainAndMount();

    releaseCreateAgreementLock("different-owner");
    expect(releaseRetainedCreateAgreementLock("different-hash")).toBe(false);

    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(locks.state.held).toBe(true);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(mounted.result.current.result?.status).toBe("pending");
  });

  it("does not overwrite an unresolved registry entry from the hook flow", async () => {
    const { handle, mounted } = await retainAndMount();
    const before = getRetainedCreateAgreement();

    expect(
      retainCreateAgreementLock(handle, {
        hash: "second-hash",
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
      }),
    ).toBe(false);

    expect(getRetainedCreateAgreement()).toEqual(before);
    expect(locks.state.held).toBe(true);
    expect(mounted.result.current.result?.status).toBe("pending");
  });

  it("retains the submitted hash when the component unmounts before persistence fails", async () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage failed");
    });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    mockCreate.mockImplementation(async (_input, _wallet, options) => {
      await gate;
      try {
        await options?.onTransactionSubmitted?.(RETAINED_HASH);
      } catch {
        // The service wraps persistence failures after submission.
      }
      throw new ContractTransactionError("storage", "storage failed", {
        hash: RETAINED_HASH,
      });
    });

    const { result, unmount } = renderHook(() => useCreateAgreement());
    const createPromise = result.current.create(INPUT);
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));
    unmount();
    finish();
    await act(async () => {
      await createPromise;
    });

    expect(getRetainedCreateAgreement()).toEqual(
      expect.objectContaining({
        hash: RETAINED_HASH,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        ownerId: expect.any(String),
      }),
    );
    expect(locks.state.held).toBe(true);
  });

  it("retains the hash in an unscoped fail-closed entry when scope lookup fails", async () => {
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", "");
    mockCreate.mockImplementation(async (_input, _wallet, options) => {
      try {
        await options?.onTransactionSubmitted?.(RETAINED_HASH);
      } catch {
        // The service wraps persistence failures after submission.
      }
      throw new ContractTransactionError("storage", "scope lookup failed", {
        hash: RETAINED_HASH,
      });
    });

    const { result, unmount } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.result?.status).toBe("pending");
    expect(result.current.errorType).toBe("storage");
    expect(result.current.error).toContain("scope");
    expect(getRetainedCreateAgreement()).toEqual(
      expect.objectContaining({
        hash: RETAINED_HASH,
        contractId: null,
        networkPassphrase: null,
        ownerId: expect.any(String),
        scopeError: expect.any(String),
      }),
    );
    expect(locks.state.held).toBe(true);

    unmount();
    const remounted = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(remounted.result.current.result?.status).toBe("pending"),
    );
    expect(remounted.result.current.error).toContain(
      "Recovery scope could not be saved",
    );
    expect(locks.state.held).toBe(true);
  });


  it("retains the lock and registry for an unknown RPC submission outcome", async () => {
    mockCreate.mockRejectedValueOnce(
      new ContractTransactionError(
        "rpc",
        "Could not send the transaction to Soroban RPC. The transaction may or may not have been submitted.",
        { hash: RETAINED_HASH },
      ),
    );

    const { result, unmount } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.result?.status).toBe("pending");
    expect(result.current.errorType).toBe("rpc");
    expect(getRetainedCreateAgreement()).toEqual(
      expect.objectContaining({
        hash: RETAINED_HASH,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        ownerId: expect.any(String),
        errorKind: "rpc",
      }),
    );
    expect(locks.state.held).toBe(true);

    mockCreate.mockClear();
    let second: unknown;
    await act(async () => {
      second = await result.current.create(INPUT);
    });
    expect(second).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(locks.state.held).toBe(true);

    unmount();
    const remounted = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(remounted.result.current.result?.status).toBe("pending"),
    );
    expect(remounted.result.current.errorType).toBe("rpc");
    expect(remounted.result.current.error).toContain("outcome is unknown");
    expect(locks.state.held).toBe(true);
  });

  it("does not retain the lock for a definitively rejected submission", async () => {
    mockCreate.mockRejectedValueOnce(
      new ContractTransactionError(
        "not_submitted",
        "Soroban RPC rejected the transaction before it was included in a ledger.",
        { hash: "rejected-hash" },
      ),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });

    expect(result.current.result).toBeNull();
    expect(result.current.errorType).toBe("not_submitted");
    expect(getRetainedCreateAgreement()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(locks.state.held).toBe(false);
  });

  it("keeps the retained pending hash, error state, registry, and lock when reset is called after a storage error", async () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("storage failed");
    });
    mockCreate.mockImplementation(async (_input, _wallet, options) => {
      try {
        await options?.onTransactionSubmitted?.(RETAINED_HASH);
      } catch {
        // The service wraps persistence failures after submission.
      }
      throw new ContractTransactionError("storage", "storage failed", {
        hash: RETAINED_HASH,
      });
    });

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });
    const retainedBefore = getRetainedCreateAgreement();
    const errorBefore = result.current.error;

    act(() => {
      result.current.reset();
    });

    expect(result.current.result?.status).toBe("pending");
    if (result.current.result?.status === "pending") {
      expect(result.current.result.hash).toBe(RETAINED_HASH);
    }
    expect(result.current.error).toBe(errorBefore);
    expect(result.current.errorType).toBe("storage");
    expect(result.current.errorHash).toBe(RETAINED_HASH);
    expect(getRetainedCreateAgreement()).toEqual(retainedBefore);
    expect(locks.state.held).toBe(true);
  });

  it("still checks status after reset and releases the retained lock exactly once on confirmation", async () => {
    const { releaseSpy, mounted } = await retainAndMount();

    act(() => {
      mounted.result.current.reset();
    });
    expect(mounted.result.current.result?.status).toBe("pending");

    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: RETAINED_HASH,
      ledger: 950,
    });
    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });
    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(pollMock).toHaveBeenCalledWith(RETAINED_HASH, serverMock);
    expect(mounted.result.current.result?.status).toBe("confirmed");
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(locks.state.held).toBe(false);
  });

  it("resets normally after the retained transaction is resolved", async () => {
    const { mounted } = await retainAndMount();
    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: RETAINED_HASH,
      ledger: 951,
      returnValue: BigInt("7"),
      agreementId: "7",
    });
    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(mounted.result.current.agreementId).toBe("7");

    act(() => {
      mounted.result.current.reset();
    });

    expect(mounted.result.current.result).toBeNull();
    expect(mounted.result.current.error).toBeNull();
    expect(mounted.result.current.errorType).toBeNull();
    expect(mounted.result.current.errorHash).toBeNull();
    expect(mounted.result.current.agreementId).toBeNull();
  });

  it("keeps protection when reset is called after an unknown RPC outcome and blocks another creation", async () => {
    mockCreate.mockRejectedValueOnce(
      new ContractTransactionError(
        "rpc",
        "Could not send the transaction to Soroban RPC. The transaction may or may not have been submitted.",
        { hash: RETAINED_HASH },
      ),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });
    const retainedBefore = getRetainedCreateAgreement();

    act(() => {
      result.current.reset();
    });

    expect(result.current.result?.status).toBe("pending");
    if (result.current.result?.status === "pending") {
      expect(result.current.result.hash).toBe(RETAINED_HASH);
    }
    expect(result.current.errorType).toBe("rpc");
    expect(result.current.errorHash).toBe(RETAINED_HASH);
    expect(getRetainedCreateAgreement()).toEqual(retainedBefore);
    expect(locks.state.held).toBe(true);

    mockCreate.mockClear();
    let second: unknown;
    await act(async () => {
      second = await result.current.create(INPUT);
    });
    expect(second).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(locks.state.held).toBe(true);
  });

  it("keeps the recovered pending transaction when reset is called after a remount", async () => {
    const { handle, mounted } = await retainAndMount();
    mounted.unmount();

    const remounted = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(remounted.result.current.result?.status).toBe("pending"),
    );
    const retainedBefore = getRetainedCreateAgreement();

    act(() => {
      remounted.result.current.reset();
    });

    expect(remounted.result.current.result?.status).toBe("pending");
    if (remounted.result.current.result?.status === "pending") {
      expect(remounted.result.current.result.hash).toBe(RETAINED_HASH);
    }
    expect(remounted.result.current.errorHash).toBe(RETAINED_HASH);
    expect(getRetainedCreateAgreement()).toEqual(retainedBefore);
    expect(getRetainedCreateAgreement()?.ownerId).toBe(handle.ownerId);
    expect(locks.state.held).toBe(true);
  });

  it("does not erase a pending localStorage recovery without a registry entry when reset is called", async () => {
    store.set(
      "stagepay:pending-create-agreement:v1",
      JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: FIXTURE_TRANSACTION_HASH,
        client: mockWallet.address,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(result.current.result?.status).toBe("pending"),
    );

    act(() => {
      result.current.reset();
    });

    expect(result.current.result?.status).toBe("pending");
    if (result.current.result?.status === "pending") {
      expect(result.current.result.hash).toBe(FIXTURE_TRANSACTION_HASH);
    }
    expect(getRetainedCreateAgreement()).toBeNull();
  });

  it("allows reset after a retained transaction fails through status polling", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    pollMock.mockResolvedValueOnce({
      status: "failed",
      hash: RETAINED_HASH,
      ledger: 952,
      resultCode: "tx_failed",
      message: "failed on-chain",
    });
    serverMock.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, { status: "FAILED" }),
    );

    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(mounted.result.current.result?.status).toBe("failed");
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(locks.state.held).toBe(false);

    act(() => {
      mounted.result.current.reset();
    });

    expect(mounted.result.current.result).toBeNull();
    expect(mounted.result.current.error).toBeNull();
    expect(mounted.result.current.errorType).toBeNull();
    expect(mounted.result.current.errorHash).toBeNull();
    expect(mounted.result.current.agreementId).toBeNull();
  });

  it("keeps the retained pending hash, error state, registry, and lock when reset is called after a submission error", async () => {
    mockCreate.mockRejectedValueOnce(
      new ContractTransactionError(
        "submission",
        "Could not submit the transaction. The transaction may or may not have been submitted.",
        { hash: RETAINED_HASH },
      ),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await act(async () => {
      await result.current.create(INPUT);
    });
    const retainedBefore = getRetainedCreateAgreement();
    const errorBefore = result.current.error;

    expect(retainedBefore).toEqual(
      expect.objectContaining({
        hash: RETAINED_HASH,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        ownerId: expect.any(String),
        errorKind: "submission",
      }),
    );
    expect(result.current.error).toBe(errorBefore);
    expect(result.current.errorType).toBe("submission");
    expect(result.current.errorHash).toBe(RETAINED_HASH);
    expect(locks.state.held).toBe(true);

    act(() => {
      result.current.reset();
    });

    expect(result.current.result?.status).toBe("pending");
    if (result.current.result?.status === "pending") {
      expect(result.current.result.hash).toBe(RETAINED_HASH);
    }
    expect(result.current.error).toBe(errorBefore);
    expect(result.current.errorType).toBe("submission");
    expect(result.current.errorHash).toBe(RETAINED_HASH);
    expect(getRetainedCreateAgreement()).toEqual(retainedBefore);
    expect(locks.state.held).toBe(true);
  });

  it("polls the exact recovered hash after reset for a localStorage-only recovery and clears storage on confirmation", async () => {
    const storedHash = FIXTURE_TRANSACTION_HASH;
    store.set(
      "stagepay:pending-create-agreement:v1",
      JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: storedHash,
        client: mockWallet.address,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(result.current.result?.status).toBe("pending"),
    );

    act(() => {
      result.current.reset();
    });

    expect(result.current.result?.status).toBe("pending");
    if (result.current.result?.status === "pending") {
      expect(result.current.result.hash).toBe(storedHash);
    }
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(locks.state.held).toBe(false);
    expect(store.has("stagepay:pending-create-agreement:v1")).toBe(true);

    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: storedHash,
      ledger: 953,
    });
    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(pollMock).toHaveBeenCalledWith(storedHash, serverMock);
    expect(result.current.result?.status).toBe("confirmed");
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(locks.state.held).toBe(false);
    expect(store.has("stagepay:pending-create-agreement:v1")).toBe(false);
  });

  it("keeps pending state, lock and storage when verification fails and allows a retry to complete once", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    store.set(
      "stagepay:pending-create-agreement:v1",
      JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: RETAINED_HASH,
        client: mockWallet.address,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    const unrelated = buildCreateAgreementTransaction({
      contractId: FIXTURE_XLM_SAC_ID,
    });
    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: RETAINED_HASH,
      ledger: 900,
    });
    serverMock.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(unrelated),
    );

    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(mounted.result.current.result?.status).toBe("pending");
    expect(mounted.result.current.errorType).toBe("verification");
    expect(mounted.result.current.errorHash).toBe(RETAINED_HASH);
    expect(mounted.result.current.error).toContain(
      "does not match the requested transaction hash",
    );
    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(locks.state.held).toBe(true);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(store.has("stagepay:pending-create-agreement:v1")).toBe(true);

    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: RETAINED_HASH,
      ledger: 901,
    });
    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(mounted.result.current.result?.status).toBe("confirmed");
    expect(mounted.result.current.error).toBeNull();
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(locks.state.held).toBe(false);
    expect(store.has("stagepay:pending-create-agreement:v1")).toBe(false);
  });

  it("rejects a fabricated localStorage record pointing to an unrelated transaction", async () => {
    const unrelated = buildCreateAgreementTransaction({
      contractId: FIXTURE_XLM_SAC_ID,
    });
    const unrelatedHash = hashTransactionHex(unrelated);
    store.set(
      "stagepay:pending-create-agreement:v1",
      JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: unrelatedHash,
        client: mockWallet.address,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: unrelatedHash,
      ledger: 900,
    });
    serverMock.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(unrelated),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(result.current.result?.status).toBe("pending"),
    );

    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(result.current.result?.status).toBe("pending");
    expect(result.current.errorType).toBe("verification");
    expect(result.current.error).toContain(
      "does not invoke the configured StagePay contract",
    );
    expect(store.has("stagepay:pending-create-agreement:v1")).toBe(true);
    expect(getRetainedCreateAgreement()).toBeNull();
  });

  const OTHER_RETAINED_HASH = "cd".repeat(32);

  it("preserves storage and does not release a mismatched retained lock on verified completion", async () => {
    store.set(
      "stagepay:pending-create-agreement:v1",
      JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: RETAINED_HASH,
        client: mockWallet.address,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const { result } = renderHook(() => useCreateAgreement());
    await waitFor(() =>
      expect(result.current.result?.status).toBe("pending"),
    );

    const handle = await acquireCreateAgreementLock();
    const releaseSpy = vi.fn();
    const originalRelease = handle.release;
    handle.release = () => {
      releaseSpy();
      originalRelease();
    };
    retainCreateAgreementLock(handle, {
      hash: OTHER_RETAINED_HASH,
      contractId: CONTRACT_ID,
      networkPassphrase: PASSPHRASE,
      client: mockWallet.address,
    });

    const storageKey = "stagepay:pending-create-agreement:v1";
    const rawBefore = store.get(storageKey);
    const retainedBefore = getRetainedCreateAgreement();
    const releaseLockSpy = vi.spyOn(
      createAgreementLock,
      "releaseRetainedCreateAgreementLock",
    );

    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: RETAINED_HASH,
      ledger: 900,
    });

    await act(async () => {
      await result.current.checkPendingStatus();
    });

    expect(result.current.result?.status).toBe("confirmed");
    expect(store.get(storageKey)).toBe(rawBefore);
    expect(getRetainedCreateAgreement()).toEqual(retainedBefore);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(releaseLockSpy).not.toHaveBeenCalled();
  });

  it("keeps the retained hash, lock and storage when verification reports NOT_FOUND", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    store.set(
      "stagepay:pending-create-agreement:v1",
      JSON.stringify({
        version: 1,
        contractId: CONTRACT_ID,
        networkPassphrase: PASSPHRASE,
        hash: RETAINED_HASH,
        client: mockWallet.address,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    pollMock.mockResolvedValueOnce({
      status: "confirmed",
      hash: RETAINED_HASH,
      ledger: 900,
    });
    serverMock.getTransaction.mockResolvedValueOnce(
      buildGetTransactionResponse(FIXTURE_TRANSACTION, {
        status: "NOT_FOUND",
      }),
    );

    await act(async () => {
      await mounted.result.current.checkPendingStatus();
    });

    expect(mounted.result.current.result?.status).toBe("pending");
    expect(mounted.result.current.error).toBeNull();
    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(locks.state.held).toBe(true);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(store.has("stagepay:pending-create-agreement:v1")).toBe(true);
  });

});
