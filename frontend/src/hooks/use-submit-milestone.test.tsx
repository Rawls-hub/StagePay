import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  submitMilestone,
  type MilestoneActionAgreement,
  type SubmissionMilestone,
} from "@/services/submit-milestone";
import { ContractTransactionError } from "@/services/transactions";
import { useSubmitMilestone } from "./use-submit-milestone";

vi.mock("@/services/submit-milestone", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/services/submit-milestone")>();
  return { ...actual, submitMilestone: vi.fn() };
});

const mockSubmitMilestone = vi.mocked(submitMilestone);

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
const HASH = "ab".repeat(32);
const AGREEMENT: MilestoneActionAgreement = {
  status: "Active",
  freelancer: FREELANCER,
};
const MILESTONE: SubmissionMilestone = { status: "Pending", deadline: "9999999999" };

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useSubmitMilestone", () => {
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

  it("sends the connected wallet and all arguments on success", async () => {
    mockSubmitMilestone.mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 12,
    });

    const { result } = renderHook(() => useSubmitMilestone());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });

    expect(mockSubmitMilestone).toHaveBeenCalledWith(
      "7",
      0,
      HASH,
      { address: FREELANCER, networkPassphrase: "Test SDF Network ; September 2015" },
      AGREEMENT,
      MILESTONE,
    );
    expect((returned as { status: string }).status).toBe("confirmed");
    expect(result.current.result?.status).toBe("confirmed");
    expect(result.current.error).toBeNull();
  });

  it("does not call the service when the wallet is disconnected or not on Testnet", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = "";

    const { result } = renderHook(() => useSubmitMilestone());
    await act(async () => {
      await result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });
    expect(mockSubmitMilestone).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Connect a Freighter wallet before submitting a milestone.",
    );

    mockWallet.isConnected = true;
    mockWallet.address = FREELANCER;
    mockWallet.isTestnet = false;
    await act(async () => {
      await result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });
    expect(mockSubmitMilestone).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Switch Freighter to Stellar Testnet before submitting a milestone.",
    );
  });

  it("prevents duplicate submissions in flight and while pending", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockSubmitMilestone>>>();
    mockSubmitMilestone.mockReturnValue(deferred.promise as never);

    const { result } = renderHook(() => useSubmitMilestone());
    let first: Promise<unknown> | undefined;
    act(() => {
      first = result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));

    let second: unknown;
    await act(async () => {
      second = await result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });
    expect(second).toBeNull();
    expect(mockSubmitMilestone).toHaveBeenCalledTimes(1);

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
      second = await result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });
    expect(second).toBeNull();
    expect(result.current.error).toContain("still pending");
    expect(mockSubmitMilestone).toHaveBeenCalledTimes(1);
  });

  it("exposes rejected signing and simulation errors", async () => {
    mockSubmitMilestone.mockRejectedValueOnce(
      new ContractTransactionError("user_rejected", "You rejected the signing request."),
    );
    const { result } = renderHook(() => useSubmitMilestone());
    await act(async () => {
      await result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });
    expect(result.current.errorType).toBe("user_rejected");
    expect(result.current.result).toBeNull();

    mockSubmitMilestone.mockRejectedValueOnce(
      new ContractTransactionError("simulation", "simulation failed", {
        hash: "sim-hash",
      }),
    );
    await act(async () => {
      await result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });
    expect(result.current.errorType).toBe("simulation");
    expect(result.current.errorHash).toBe("sim-hash");
  });

  it("keeps a failed on-chain result with its hash", async () => {
    mockSubmitMilestone.mockResolvedValue({
      status: "failed",
      hash: "failed-hash",
      ledger: 5,
      resultCode: "tx_failed",
      message: "The transaction failed on-chain.",
    });

    const { result } = renderHook(() => useSubmitMilestone());
    await act(async () => {
      await result.current.submit("7", 0, HASH, AGREEMENT, MILESTONE);
    });
    expect(result.current.result?.status).toBe("failed");
    if (result.current.result?.status === "failed") {
      expect(result.current.result.hash).toBe("failed-hash");
    }
    expect(result.current.error).toBeNull();
  });
});
