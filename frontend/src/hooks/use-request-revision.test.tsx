import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  requestRevision as requestRevisionService,
  type RevisionAgreement,
  type RevisionMilestone,
} from "@/services/request-revision";
import { ContractTransactionError } from "@/services/transactions";
import { useRequestRevision } from "./use-request-revision";

vi.mock("@/services/request-revision", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/services/request-revision")>();
  return { ...actual, requestRevision: vi.fn() };
});

const mockRequestRevision = vi.mocked(requestRevisionService);

const mockWallet = {
  isInstalled: true,
  isConnected: true,
  address: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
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

const CLIENT = mockWallet.address;
const HASH = "cd".repeat(32);
const AGREEMENT: RevisionAgreement = { status: "Active", client: CLIENT };
const MILESTONE: RevisionMilestone = {
  status: "Submitted",
  submittedAt: String(Math.floor(Date.now() / 1000)),
  revisionCount: 0,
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

describe("useRequestRevision", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWallet.isConnected = true;
    mockWallet.address = CLIENT;
    mockWallet.networkPassphrase = "Test SDF Network ; September 2015";
    mockWallet.isTestnet = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends the connected wallet and all arguments on success", async () => {
    mockRequestRevision.mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 12,
    });

    const { result } = renderHook(() => useRequestRevision());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.requestRevision(
        "7",
        1,
        HASH,
        AGREEMENT,
        MILESTONE,
      );
    });

    expect(mockRequestRevision).toHaveBeenCalledWith(
      "7",
      1,
      HASH,
      { address: CLIENT, networkPassphrase: "Test SDF Network ; September 2015" },
      AGREEMENT,
      MILESTONE,
    );
    expect((returned as { status: string }).status).toBe("confirmed");
    expect(result.current.result?.status).toBe("confirmed");
  });

  it("does not call the service when the wallet is disconnected or not on Testnet", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = "";
    const { result } = renderHook(() => useRequestRevision());
    await act(async () => {
      await result.current.requestRevision("7", 1, HASH, AGREEMENT, MILESTONE);
    });
    expect(mockRequestRevision).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Connect a Freighter wallet before requesting a revision.",
    );

    mockWallet.isConnected = true;
    mockWallet.address = CLIENT;
    mockWallet.isTestnet = false;
    await act(async () => {
      await result.current.requestRevision("7", 1, HASH, AGREEMENT, MILESTONE);
    });
    expect(mockRequestRevision).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Switch Freighter to Stellar Testnet before requesting a revision.",
    );
  });

  it("prevents duplicate requests in flight and while pending", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockRequestRevision>>>();
    mockRequestRevision.mockReturnValue(deferred.promise as never);

    const { result } = renderHook(() => useRequestRevision());
    let first: Promise<unknown> | undefined;
    act(() => {
      first = result.current.requestRevision("7", 1, HASH, AGREEMENT, MILESTONE);
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));

    let second: unknown;
    await act(async () => {
      second = await result.current.requestRevision("7", 1, HASH, AGREEMENT, MILESTONE);
    });
    expect(second).toBeNull();
    expect(mockRequestRevision).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve({
        status: "pending",
        hash: "pending-hash",
        message: "still pending",
      });
      await first;
    });
    expect(result.current.result?.status).toBe("pending");

    await act(async () => {
      second = await result.current.requestRevision("7", 1, HASH, AGREEMENT, MILESTONE);
    });
    expect(second).toBeNull();
    expect(result.current.error).toContain("still pending");
    expect(mockRequestRevision).toHaveBeenCalledTimes(1);
  });

  it("exposes rejected signing and simulation errors", async () => {
    mockRequestRevision.mockRejectedValueOnce(
      new ContractTransactionError("user_rejected", "You rejected the signing request."),
    );
    const { result } = renderHook(() => useRequestRevision());
    await act(async () => {
      await result.current.requestRevision("7", 1, HASH, AGREEMENT, MILESTONE);
    });
    expect(result.current.errorType).toBe("user_rejected");
    expect(result.current.result).toBeNull();

    mockRequestRevision.mockRejectedValueOnce(
      new ContractTransactionError("simulation", "simulation failed", {
        hash: "sim-hash",
      }),
    );
    await act(async () => {
      await result.current.requestRevision("7", 1, HASH, AGREEMENT, MILESTONE);
    });
    expect(result.current.errorType).toBe("simulation");
    expect(result.current.errorHash).toBe("sim-hash");
  });

  it("keeps a failed on-chain result with its hash", async () => {
    mockRequestRevision.mockResolvedValue({
      status: "failed",
      hash: "failed-hash",
      ledger: 5,
      resultCode: "tx_failed",
      message: "The transaction failed on-chain.",
    });

    const { result } = renderHook(() => useRequestRevision());
    await act(async () => {
      await result.current.requestRevision("7", 1, HASH, AGREEMENT, MILESTONE);
    });
    expect(result.current.result?.status).toBe("failed");
    if (result.current.result?.status === "failed") {
      expect(result.current.result.hash).toBe("failed-hash");
    }
    expect(result.current.error).toBeNull();
  });
});
