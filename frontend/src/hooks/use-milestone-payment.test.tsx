import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { approveMilestone } from "@/services/approve-milestone";
import { claimAutoRelease } from "@/services/claim-auto-release";
import { refundExpiredMilestone } from "@/services/refund-expired-milestone";
import { ContractTransactionError } from "@/services/transactions";
import { useApproveMilestone } from "./use-approve-milestone";
import { useClaimAutoRelease } from "./use-claim-auto-release";
import { useRefundExpiredMilestone } from "./use-refund-expired-milestone";

vi.mock("@/services/approve-milestone", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/approve-milestone")>();
  return { ...actual, approveMilestone: vi.fn() };
});
vi.mock("@/services/claim-auto-release", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/claim-auto-release")>();
  return { ...actual, claimAutoRelease: vi.fn() };
});
vi.mock("@/services/refund-expired-milestone", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/refund-expired-milestone")>();
  return { ...actual, refundExpiredMilestone: vi.fn() };
});

const mockApprove = vi.mocked(approveMilestone);
const mockClaim = vi.mocked(claimAutoRelease);
const mockRefund = vi.mocked(refundExpiredMilestone);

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

vi.mock("./use-wallet", () => ({ useWallet: () => mockWallet }));

const ADDRESS = mockWallet.address;
const CONNECTED = {
  address: ADDRESS,
  networkPassphrase: "Test SDF Network ; September 2015",
};

describe("milestone payment hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWallet.isConnected = true;
    mockWallet.address = ADDRESS;
    mockWallet.isTestnet = true;
    mockWallet.networkPassphrase = "Test SDF Network ; September 2015";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("useApproveMilestone sends wallet and arguments, and confirms", async () => {
    mockApprove.mockResolvedValue({ status: "confirmed", hash: "approve-hash", ledger: 15 });
    const { result } = renderHook(() => useApproveMilestone());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.approve("7", 0, { status: "Active", client: ADDRESS }, { status: "Submitted" });
    });
    expect(mockApprove).toHaveBeenCalledWith("7", 0, CONNECTED, { status: "Active", client: ADDRESS }, { status: "Submitted" });
    expect((returned as { status: string }).status).toBe("confirmed");
    expect(result.current.result?.status).toBe("confirmed");
  });

  it("useApproveMilestone guards wallet, blocks duplicates and exposes errors", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = "";
    const { result } = renderHook(() => useApproveMilestone());
    await act(async () => {
      await result.current.approve("7", 0, { status: "Active", client: ADDRESS }, { status: "Submitted" });
    });
    expect(mockApprove).not.toHaveBeenCalled();
    expect(result.current.error).toContain("Connect a Freighter wallet");

    mockWallet.isConnected = true;
    mockWallet.address = ADDRESS;
    mockWallet.isTestnet = false;
    await act(async () => {
      await result.current.approve("7", 0, { status: "Active", client: ADDRESS }, { status: "Submitted" });
    });
    expect(result.current.error).toContain("Switch Freighter to Stellar Testnet");

    mockWallet.isTestnet = true;
    let resolveDeferred!: (value: Awaited<ReturnType<typeof mockApprove>>) => void;
    const deferredPromise = new Promise<Awaited<ReturnType<typeof mockApprove>>>(
      (resolve) => {
        resolveDeferred = resolve;
      },
    );
    mockApprove.mockReturnValue(deferredPromise as never);
    let first: Promise<unknown> | undefined;
    act(() => {
      first = result.current.approve("7", 0, { status: "Active", client: ADDRESS }, { status: "Submitted" });
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));
    await act(async () => {
      await result.current.approve("7", 0, { status: "Active", client: ADDRESS }, { status: "Submitted" });
    });
    expect(mockApprove).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveDeferred({ status: "pending", hash: "pending-hash", message: "still pending" });
      await first;
    });
    expect(result.current.result?.status).toBe("pending");
    await act(async () => {
      await result.current.approve("7", 0, { status: "Active", client: ADDRESS }, { status: "Submitted" });
    });
    expect(mockApprove).toHaveBeenCalledTimes(1);
    expect(result.current.error).toContain("still pending");

    const fresh = renderHook(() => useApproveMilestone());
    mockApprove.mockRejectedValueOnce(new ContractTransactionError("user_rejected", "You rejected the signing request."));
    await act(async () => {
      await fresh.result.current.approve("7", 0, { status: "Active", client: ADDRESS }, { status: "Submitted" });
    });
    expect(fresh.result.current.errorType).toBe("user_rejected");
  });

  it("useClaimAutoRelease sends wallet and arguments, and handles pending/failed", async () => {
    mockClaim.mockResolvedValueOnce({ status: "confirmed", hash: "auto-hash", ledger: 16 });
    const { result } = renderHook(() => useClaimAutoRelease());
    await act(async () => {
      await result.current.claim("7", 0, { status: "Active" }, { status: "Submitted", submittedAt: "1" });
    });
    expect(mockClaim).toHaveBeenCalledWith("7", 0, CONNECTED, { status: "Active" }, { status: "Submitted", submittedAt: "1" });
    expect(result.current.result?.status).toBe("confirmed");

    mockClaim.mockResolvedValueOnce({ status: "failed", hash: "failed-hash", ledger: 5, resultCode: "tx_failed", message: "failed" });
    await act(async () => {
      await result.current.claim("7", 0, { status: "Active" }, { status: "Submitted", submittedAt: "1" });
    });
    expect(result.current.result?.status).toBe("failed");

    mockWallet.isConnected = false;
    await act(async () => {
      await result.current.claim("7", 0, { status: "Active" }, { status: "Submitted", submittedAt: "1" });
    });
    expect(result.current.error).toContain("Connect a Freighter wallet");
  });

  it("useRefundExpiredMilestone sends wallet and arguments, and exposes rejection errors", async () => {
    mockRefund.mockResolvedValueOnce({ status: "confirmed", hash: "refund-hash", ledger: 17 });
    const { result } = renderHook(() => useRefundExpiredMilestone());
    await act(async () => {
      await result.current.refund("7", 0, { status: "Active" }, { status: "Pending", deadline: "1" });
    });
    expect(mockRefund).toHaveBeenCalledWith("7", 0, CONNECTED, { status: "Active" }, { status: "Pending", deadline: "1" });
    expect(result.current.result?.status).toBe("confirmed");

    mockRefund.mockRejectedValueOnce(new ContractTransactionError("simulation", "simulation failed", { hash: "sim-hash" }));
    await act(async () => {
      await result.current.refund("7", 0, { status: "Active" }, { status: "Pending", deadline: "1" });
    });
    expect(result.current.errorType).toBe("simulation");
    expect(result.current.errorHash).toBe("sim-hash");

    mockWallet.isTestnet = false;
    await act(async () => {
      await result.current.refund("7", 0, { status: "Active" }, { status: "Pending", deadline: "1" });
    });
    expect(result.current.error).toContain("Switch Freighter to Stellar Testnet");
  });
});
