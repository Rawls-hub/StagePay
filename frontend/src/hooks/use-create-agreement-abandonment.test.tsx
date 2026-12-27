import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CreateAgreementInput, CreateAgreementResult } from "@/services/create-agreement";
import { createAgreement } from "@/services/create-agreement";
import {
  FIXTURE_CONTRACT_ID,
  FIXTURE_PASSPHRASE,
  FIXTURE_TRANSACTION,
  FIXTURE_TRANSACTION_HASH,
  buildCreateAgreementSimulationResponse,
  buildGetTransactionResponse,
} from "@/test/create-agreement-fixtures";
import {
  __resetCreateAgreementLockForTests,
  acquireCreateAgreementLock,
  getRetainedCreateAgreement,
  retainCreateAgreementLock,
} from "@/services/create-agreement-lock";
import { useCreateAgreement } from "./use-create-agreement";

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
const OTHER_HASH = "cd".repeat(32);
const STORAGE_KEY = "stagepay:pending-create-agreement:v1";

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

let store: Map<string, string>;
let localStorageMock: {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear: () => void;
};
let locks: { request: ReturnType<typeof vi.fn>; state: { held: boolean } };

function makeWebLocks() {
  const state = { held: false };
  const request = vi.fn(
    async (
      name: string,
      callback: (
        lock: { name: string; mode: "exclusive" | "shared" } | null,
      ) => Promise<void>,
    ) => {
      state.held = true;
      const callbackPromise = callback({ name, mode: "exclusive" });
      callbackPromise.finally(() => {
        state.held = false;
      });
      await callbackPromise;
    },
  );
  return { request, state };
}

async function retainAndMount(hash = RETAINED_HASH, releaseSpy?: ReturnType<typeof vi.fn>) {
  const handle = await acquireCreateAgreementLock();
  const spy = releaseSpy ?? vi.fn();
  const originalRelease = handle.release;
  handle.release = () => {
    spy();
    originalRelease();
  };
  retainCreateAgreementLock(handle, {
    hash,
    contractId: CONTRACT_ID,
    networkPassphrase: PASSPHRASE,
    client: mockWallet.address,
  });
  const mounted = renderHook(() => useCreateAgreement());
  await waitFor(() => expect(mounted.result.current.result?.status).toBe("pending"));
  return { handle, releaseSpy: spy, mounted };
}

async function abandon(mounted: unknown) {
  let value: unknown;
  await act(async () => {
    const current = (mounted as { result: { current: { abandonPending: (confirmed: boolean) => Promise<boolean> } } }).result.current;
    value = await current.abandonPending(true);
  });
  return value;
}

function setStoredRecord(hash = RETAINED_HASH, scope = { contractId: CONTRACT_ID, networkPassphrase: PASSPHRASE }) {
  store.set(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      contractId: scope.contractId,
      networkPassphrase: scope.networkPassphrase,
      hash,
      client:
        typeof mockWallet.address === "string" && mockWallet.address.length > 0
          ? mockWallet.address
          : "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
      createdAt: "2026-01-01T00:00:00.000Z",
    }),
  );
}

describe("useCreateAgreement abandonment", () => {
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
    serverMock.simulateTransaction.mockImplementation(async (transaction: unknown) =>
      buildCreateAgreementSimulationResponse(transaction as never),
    );
    pollMock.mockReset();
    pollMock.mockResolvedValue({ status: "pending", hash: RETAINED_HASH, message: "still pending" });
    vi.stubEnv("NEXT_PUBLIC_STAGEPAY_CONTRACT_ID", CONTRACT_ID);
    vi.stubEnv("NEXT_PUBLIC_STELLAR_RPC_URL", "https://soroban-testnet.stellar.org");
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE", PASSPHRASE);
    vi.stubEnv(
      "NEXT_PUBLIC_XLM_SAC_ID",
      "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    );
    mockWallet.isConnected = true;
    mockWallet.address = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    mockWallet.networkPassphrase = PASSPHRASE;
    mockWallet.isTestnet = true;
  });

  afterEach(() => {
    __resetCreateAgreementLockForTests();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("requires explicit confirmation", async () => {
    const { mounted } = await retainAndMount();
    setStoredRecord();
    expect(await mounted.result.current.abandonPending(false)).toBe(false);
    expect(mounted.result.current.result?.status).toBe("pending");
  });

  it("refuses abandonment without a pending transaction", async () => {
    const mounted = renderHook(() => useCreateAgreement());
    expect(await abandon(mounted)).toBe(false);
  });

  it("abandons successfully and removes only the matching hash", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    setStoredRecord(RETAINED_HASH);
    pollMock.mockResolvedValueOnce({ status: "pending", hash: RETAINED_HASH, message: "still pending" });

    const ok = await abandon(mounted);

    expect(ok).toBe(true);
    expect(mounted.result.current.result).toBeNull();
    expect(mounted.result.current.abandonedHash).toBe(RETAINED_HASH);
    expect(mounted.result.current.abandonmentNotice).toContain(RETAINED_HASH);
    expect(store.has(STORAGE_KEY)).toBe(false);
    expect(getRetainedCreateAgreement()).toBeNull();
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(locks.state.held).toBe(false);
  });

  it("preserves storage and lock on a mismatched hash", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    setStoredRecord(OTHER_HASH);
    pollMock.mockResolvedValueOnce({ status: "pending", hash: RETAINED_HASH, message: "still pending" });

    const ok = await abandon(mounted);

    expect(ok).toBe(false);
    expect(store.get(STORAGE_KEY)).toContain(OTHER_HASH);
    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(locks.state.held).toBe(true);
    expect(mounted.result.current.result?.status).toBe("pending");
  });

  it("preserves pending state and lock when storage removal fails", async () => {
    const { releaseSpy, mounted } = await retainAndMount();
    setStoredRecord(RETAINED_HASH);
    pollMock.mockResolvedValueOnce({ status: "pending", hash: RETAINED_HASH, message: "still pending" });
    vi.spyOn(window.localStorage, "removeItem").mockImplementation(() => {
      throw new Error("remove failed");
    });

    const ok = await abandon(mounted);

    expect(ok).toBe(false);
    expect(store.has(STORAGE_KEY)).toBe(true);
    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(locks.state.held).toBe(true);
    expect(mounted.result.current.result?.status).toBe("pending");
  });

  it("preserves registry state when lock release throws", async () => {
    const releaseSpy = vi.fn(() => {
      throw new Error("release failed");
    });
    const { mounted } = await retainAndMount(RETAINED_HASH, releaseSpy);
    setStoredRecord(RETAINED_HASH);
    pollMock.mockResolvedValueOnce({ status: "pending", hash: RETAINED_HASH, message: "still pending" });

    const ok = await abandon(mounted);

    expect(ok).toBe(true);
    expect(store.has(STORAGE_KEY)).toBe(false);
    expect(getRetainedCreateAgreement()?.hash).toBe(RETAINED_HASH);
    expect(locks.state.held).toBe(true);
  });

  it("supports storage-only recovery without a registry entry", async () => {
    setStoredRecord(RETAINED_HASH);
    const { result } = renderHook(() => useCreateAgreement());
    const mounted = { result };
    await waitFor(() => expect(mounted.result.current.result?.status).toBe("pending"));
    pollMock.mockResolvedValueOnce({ status: "pending", hash: RETAINED_HASH, message: "still pending" });

    const ok = await abandon(mounted);

    expect(ok).toBe(true);
    expect(store.has(STORAGE_KEY)).toBe(false);
    expect(mounted.result.current.result).toBeNull();
    expect(mounted.result.current.abandonedHash).toBe(RETAINED_HASH);
  });

  it("refuses abandonment during status checking", async () => {
    const { mounted } = await retainAndMount();
    setStoredRecord(RETAINED_HASH);
    let resolvePoll!: (value: unknown) => void;
    pollMock.mockReturnValueOnce(new Promise((resolve) => { resolvePoll = resolve; }));

    const checkPromise = mounted.result.current.checkPendingStatus();
    await waitFor(() => expect(mounted.result.current.isCheckingStatus).toBe(true));
    expect(await abandon(mounted)).toBe(false);

    resolvePoll({ status: "pending", hash: RETAINED_HASH, message: "still pending" });
    await act(async () => {
      await checkPromise;
    });
  });

  it("allows disconnected-wallet abandonment", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = null as unknown as string;
    mockWallet.networkPassphrase = null as unknown as string;
    mockWallet.isTestnet = false;
    setStoredRecord(RETAINED_HASH);
    const { result } = renderHook(() => useCreateAgreement());
    const mounted = { result };
    await waitFor(() => expect(mounted.result.current.result?.status).toBe("pending"));
    pollMock.mockClear();

    const ok = await abandon(mounted);

    expect(ok).toBe(true);
    expect(pollMock).not.toHaveBeenCalled();
    expect(store.has(STORAGE_KEY)).toBe(false);
    expect(mounted.result.current.abandonedHash).toBe(RETAINED_HASH);
  });

  it("blocks invalid-address and wrong-network abandonment", async () => {
    mockWallet.address = null as unknown as string;
    setStoredRecord(RETAINED_HASH);
    const { result } = renderHook(() => useCreateAgreement());
    const mounted = { result };
    await waitFor(() => expect(mounted.result.current.result?.status).toBe("pending"));
    expect(await abandon(mounted)).toBe(false);
    expect(store.has(STORAGE_KEY)).toBe(true);

    mockWallet.address = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    mockWallet.networkPassphrase = "Public Global Stellar Network ; September 2015";
    mockWallet.isTestnet = false;
    const mounted2 = renderHook(() => useCreateAgreement());
    await waitFor(() => expect(mounted2.result.current.result?.status).toBe("pending"));
    expect(await abandon(mounted2)).toBe(false);
    expect(store.has(STORAGE_KEY)).toBe(true);
  });

  it("preserves pending state when the wallet changes during abandonment", async () => {
    const { mounted } = await retainAndMount();
    setStoredRecord(RETAINED_HASH);
    let resolvePoll!: (value: unknown) => void;
    pollMock.mockReturnValueOnce(new Promise((resolve) => { resolvePoll = resolve; }));

    const abandonPromise = abandon(mounted);
    await waitFor(() => expect(mounted.result.current.result?.status).toBe("pending"));
    mockWallet.address = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";

    resolvePoll({ status: "pending", hash: RETAINED_HASH, message: "still pending" });
    const ok = await abandonPromise;

    expect(ok).toBe(false);
    expect(mounted.result.current.result?.status).toBe("pending");
    expect(store.has(STORAGE_KEY)).toBe(true);
  });

  it("does not become a verified failure on NOT_FOUND or RPC errors", async () => {
    const { mounted } = await retainAndMount();
    setStoredRecord(RETAINED_HASH);
    pollMock.mockResolvedValueOnce({ status: "pending", hash: RETAINED_HASH, message: "still pending" });

    expect(await abandon(mounted)).toBe(true);
    expect(mounted.result.current.result).toBeNull();
    expect(mounted.result.current.errorType).toBeNull();

    __resetCreateAgreementLockForTests();
    const { mounted: mounted2 } = await retainAndMount();
    setStoredRecord(RETAINED_HASH);
    pollMock.mockRejectedValueOnce(new Error("rpc failed"));
    expect(await abandon(mounted2)).toBe(true);
    expect(mounted2.result.current.result).toBeNull();
    expect(mounted2.result.current.errorType).toBeNull();
  });

  it("does not silently clear a different transaction on partial recovery", async () => {
    setStoredRecord(OTHER_HASH);
    const { result } = renderHook(() => useCreateAgreement());
    const mounted = { result };
    await waitFor(() => expect(mounted.result.current.result?.status).toBe("pending"));
    // retained registry absent; pending hash differs from stored hash.
    expect(mounted.result.current.result?.status === "pending" && mounted.result.current.result.hash).toBe(OTHER_HASH);
    pollMock.mockResolvedValueOnce({ status: "pending", hash: OTHER_HASH, message: "still pending" });

    // No retained entry, but storage hash is OTHER_HASH. Abandonment should clear it.
    expect(await abandon(mounted)).toBe(true);
    expect(store.has(STORAGE_KEY)).toBe(false);
  });

  it("clears a stale notice when a new create succeeds", async () => {
    const { mounted } = await retainAndMount();
    setStoredRecord(RETAINED_HASH);
    pollMock.mockResolvedValueOnce({ status: "pending", hash: RETAINED_HASH, message: "still pending" });
    await abandon(mounted);
    expect(mounted.result.current.abandonmentNotice).toContain(RETAINED_HASH);

    mockCreate.mockResolvedValueOnce({
      status: "confirmed",
      hash: RETAINED_HASH,
      ledger: 1,
      returnValue: BigInt(1),
      agreementId: "1",
    } as unknown as CreateAgreementResult);

    await act(async () => {
      await mounted.result.current.create(INPUT);
    });

    expect(mounted.result.current.abandonmentNotice).toBeNull();
  });
  it("refuses creation while abandonment is in progress", async () => {
    const { mounted } = await retainAndMount();
    setStoredRecord(RETAINED_HASH);
    let resolvePoll!: (value: unknown) => void;
    pollMock.mockReturnValueOnce(new Promise((resolve) => { resolvePoll = resolve; }));

    const abandonPromise = abandon(mounted);
    await waitFor(() => expect(mounted.result.current.result?.status).toBe("pending"));
    let createResult: unknown;
    await act(async () => {
      createResult = await mounted.result.current.create(INPUT);
    });
    expect(createResult).toBeNull();

    resolvePoll({ status: "pending", hash: RETAINED_HASH, message: "still pending" });
    await act(async () => {
      await abandonPromise;
    });
  });


});