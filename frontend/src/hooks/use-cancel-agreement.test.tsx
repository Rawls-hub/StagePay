import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runCancelAction, type CancelAgreementInfo, type CancelMilestoneInfo } from "@/services/cancel-agreement";
import { ContractTransactionError } from "@/services/transactions";
import { useCancelAgreement } from "./use-cancel-agreement";

vi.mock("@/services/cancel-agreement", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/cancel-agreement")>();
  return { ...actual, runCancelAction: vi.fn() };
});

const mockRunCancelAction = vi.mocked(runCancelAction);

const ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const mockWallet = {
  isInstalled: true,
  isConnected: true,
  address: ADDRESS,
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

const AGREEMENT: CancelAgreementInfo = {
  status: "Active",
  client: ADDRESS,
  freelancer: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  cancelRequester: null,
  openDisputes: 0,
};
const MILESTONES: CancelMilestoneInfo[] = [{ status: "Pending" }];
const CONNECTED = { address: ADDRESS, networkPassphrase: "Test SDF Network ; September 2015" };

describe("useCancelAgreement", () => {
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

  it("runs the action with wallet, agreement and milestones", async () => {
    mockRunCancelAction.mockResolvedValue({ status: "confirmed", hash: "cancel-hash", ledger: 20 });
    const { result } = renderHook(() => useCancelAgreement());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    expect(mockRunCancelAction).toHaveBeenCalledWith("request", "7", CONNECTED, AGREEMENT, MILESTONES);
    expect((returned as { status: string }).status).toBe("confirmed");
    expect(result.current.result?.status).toBe("confirmed");
  });

  it("guards wallet connection and network", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = "";
    const { result } = renderHook(() => useCancelAgreement());
    await act(async () => {
      await result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    expect(mockRunCancelAction).not.toHaveBeenCalled();
    expect(result.current.error).toBe("Connect a Freighter wallet before changing cancellation.");

    mockWallet.isConnected = true;
    mockWallet.address = ADDRESS;
    mockWallet.isTestnet = false;
    await act(async () => {
      await result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    expect(result.current.error).toBe("Switch Freighter to Stellar Testnet before changing cancellation.");
  });

  it("blocks duplicates in flight and while pending", async () => {
    let resolveDeferred!: (value: Awaited<ReturnType<typeof mockRunCancelAction>>) => void;
    const deferred = new Promise<Awaited<ReturnType<typeof mockRunCancelAction>>>((resolve) => {
      resolveDeferred = resolve;
    });
    mockRunCancelAction.mockReturnValue(deferred as never);

    const { result } = renderHook(() => useCancelAgreement());
    let first: Promise<unknown> | undefined;
    act(() => {
      first = result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));
    await act(async () => {
      await result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    expect(mockRunCancelAction).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDeferred({ status: "pending", hash: "pending-hash", message: "still pending" });
      await first;
    });
    expect(result.current.result?.status).toBe("pending");

    await act(async () => {
      await result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    expect(result.current.error).toContain("still pending");
    expect(mockRunCancelAction).toHaveBeenCalledTimes(1);
  });

  it("exposes rejection, simulation and failed outcomes", async () => {
    const { result } = renderHook(() => useCancelAgreement());
    mockRunCancelAction.mockRejectedValueOnce(new ContractTransactionError("user_rejected", "You rejected the signing request."));
    await act(async () => {
      await result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    expect(result.current.errorType).toBe("user_rejected");

    mockRunCancelAction.mockRejectedValueOnce(new ContractTransactionError("simulation", "simulation failed", { hash: "sim-hash" }));
    await act(async () => {
      await result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    expect(result.current.errorType).toBe("simulation");
    expect(result.current.errorHash).toBe("sim-hash");

    mockRunCancelAction.mockResolvedValueOnce({ status: "failed", hash: "failed-hash", ledger: 5, resultCode: "tx_failed", message: "failed" });
    await act(async () => {
      await result.current.run("request", "7", AGREEMENT, MILESTONES);
    });
    expect(result.current.result?.status).toBe("failed");
    expect(result.current.error).toBeNull();
  });
});
