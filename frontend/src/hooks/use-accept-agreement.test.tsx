import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { acceptAgreement } from "@/services/accept-agreement";
import { ContractTransactionError } from "@/services/transactions";
import { useAcceptAgreement } from "./use-accept-agreement";

vi.mock("@/services/accept-agreement", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/services/accept-agreement")>();
  return { ...actual, acceptAgreement: vi.fn() };
});

const mockAcceptAgreement = vi.mocked(acceptAgreement);

const mockWallet = {
  isInstalled: true,
  isConnected: true,
  address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  network: "Testnet",
  networkPassphrase: "Test SDF Network ; September 2015",
  isTestnet: true,
  isConnecting: false,
  isDisconnecting: false,
  error: null,
  connect: vi.fn(),
  disconnect: vi.fn(),
  refresh: vi.fn(),
  clearError: vi.fn(),
};

vi.mock("./use-wallet", () => ({
  useWallet: () => mockWallet,
}));

const FREELANCER = mockWallet.address;

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAcceptAgreement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWallet.isConnected = true;
    mockWallet.address = FREELANCER;
    mockWallet.networkPassphrase = "Test SDF Network ; September 2015";
    mockWallet.isTestnet = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends the connected freelancer wallet to the service on success", async () => {
    mockAcceptAgreement.mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 12,
    });

    const { result } = renderHook(() => useAcceptAgreement());

    let returned: Awaited<ReturnType<typeof result.current.accept>> | undefined;
    await act(async () => {
      returned = await result.current.accept("7");
    });

    expect(mockAcceptAgreement).toHaveBeenCalledWith("7", {
      address: FREELANCER,
      networkPassphrase: "Test SDF Network ; September 2015",
    });
    expect(returned?.status).toBe("confirmed");
    expect(result.current.result?.status).toBe("confirmed");
    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("does not call the service when the wallet is disconnected", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = "";

    const { result } = renderHook(() => useAcceptAgreement());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.accept("7");
    });

    expect(returned).toBeNull();
    expect(mockAcceptAgreement).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Connect a Freighter wallet before accepting an agreement.",
    );
  });

  it("does not call the service when the wallet is not on Testnet", async () => {
    mockWallet.isTestnet = false;

    const { result } = renderHook(() => useAcceptAgreement());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.accept("7");
    });

    expect(returned).toBeNull();
    expect(mockAcceptAgreement).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Switch Freighter to Stellar Testnet before accepting an agreement.",
    );
  });

  it("prevents duplicate submissions while a transaction is in flight", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockAcceptAgreement>>>();
    mockAcceptAgreement.mockReturnValue(deferred.promise as never);

    const { result } = renderHook(() => useAcceptAgreement());

    let first: Promise<unknown> | undefined;
    act(() => {
      first = result.current.accept("7");
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));

    let second: unknown;
    await act(async () => {
      second = await result.current.accept("7");
    });

    expect(second).toBeNull();
    expect(mockAcceptAgreement).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve({
        status: "confirmed",
        hash: "late-hash",
        ledger: 1,
      });
      await first;
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(false));
  });

  it("blocks another submission while a transaction is pending", async () => {
    mockAcceptAgreement.mockResolvedValue({
      status: "pending",
      hash: "pending-hash",
      message: "still pending",
    });

    const { result } = renderHook(() => useAcceptAgreement());
    await act(async () => {
      await result.current.accept("7");
    });
    expect(result.current.result?.status).toBe("pending");

    let second: unknown;
    await act(async () => {
      second = await result.current.accept("7");
    });

    expect(second).toBeNull();
    expect(mockAcceptAgreement).toHaveBeenCalledTimes(1);
    expect(result.current.error).toContain("still pending");
    expect(result.current.errorHash).toBe("pending-hash");
  });

  it("keeps a failed on-chain result with its hash", async () => {
    mockAcceptAgreement.mockResolvedValue({
      status: "failed",
      hash: "failed-hash",
      ledger: 5,
      resultCode: "tx_failed",
      message: "The transaction failed on-chain.",
    });

    const { result } = renderHook(() => useAcceptAgreement());
    await act(async () => {
      await result.current.accept("7");
    });

    expect(result.current.result?.status).toBe("failed");
    if (result.current.result?.status === "failed") {
      expect(result.current.result.hash).toBe("failed-hash");
      expect(result.current.result.resultCode).toBe("tx_failed");
    }
    expect(result.current.error).toBeNull();
    expect(result.current.isSubmitting).toBe(false);
  });

  it("exposes a rejected signing request and does not mark it pending", async () => {
    mockAcceptAgreement.mockRejectedValue(
      new ContractTransactionError(
        "user_rejected",
        "You rejected the signing request. No transaction was submitted.",
      ),
    );

    const { result } = renderHook(() => useAcceptAgreement());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.accept("7");
    });

    expect(returned).toBeNull();
    expect(result.current.result).toBeNull();
    expect(result.current.errorType).toBe("user_rejected");
    expect(result.current.error).toBe(
      "You rejected the signing request. No transaction was submitted.",
    );

    mockAcceptAgreement.mockResolvedValue({
      status: "confirmed",
      hash: "next-hash",
      ledger: 2,
    });
    await act(async () => {
      await result.current.accept("7");
    });
    expect(mockAcceptAgreement).toHaveBeenCalledTimes(2);
    expect(result.current.result?.status).toBe("confirmed");
  });

  it("exposes simulation and RPC errors with hash and type", async () => {
    mockAcceptAgreement.mockRejectedValue(
      new ContractTransactionError("simulation", "simulation failed", {
        hash: "simulation-hash",
        contractErrorCode: 2,
      }),
    );

    const { result } = renderHook(() => useAcceptAgreement());
    await act(async () => {
      await result.current.accept("7");
    });

    expect(result.current.errorType).toBe("simulation");
    expect(result.current.errorHash).toBe("simulation-hash");
    expect(result.current.error).toBe("simulation failed");
    expect(result.current.result).toBeNull();
  });

  it("does not update state after unmount", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockAcceptAgreement>>>();
    mockAcceptAgreement.mockReturnValue(deferred.promise as never);

    const { result, unmount } = renderHook(() => useAcceptAgreement());
    act(() => {
      void result.current.accept("7");
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));

    unmount();

    await act(async () => {
      deferred.resolve({
        status: "confirmed",
        hash: "late-hash",
        ledger: 1,
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  });
});
