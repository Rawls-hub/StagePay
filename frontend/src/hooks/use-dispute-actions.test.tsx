import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openDispute, resolveDispute } from "@/services/dispute-actions";
import { ContractTransactionError } from "@/services/transactions";
import { useOpenDispute } from "./use-open-dispute";
import { useResolveDispute } from "./use-resolve-dispute";

vi.mock("@/services/dispute-actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/dispute-actions")>();
  return { ...actual, openDispute: vi.fn(), resolveDispute: vi.fn() };
});

const mockOpenDispute = vi.mocked(openDispute);
const mockResolveDispute = vi.mocked(resolveDispute);

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const RESOLVER = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
const HASH = "ab".repeat(32);
const mockWallet = {
  isInstalled: true,
  isConnected: true,
  address: CLIENT,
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

const CONNECTED = { address: CLIENT, networkPassphrase: "Test SDF Network ; September 2015" };
const OPEN_AGREEMENT = { status: "Active" as const, client: CLIENT, freelancer: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" };
const OPEN_MILESTONE = { status: "Submitted" as const, submittedAt: "1" };
const RESOLVE_AGREEMENT = { status: "Active" as const, resolver: RESOLVER };
const RESOLVE_MILESTONE = { status: "Disputed" as const, amount: "1000" };

describe("dispute action hooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWallet.isConnected = true;
    mockWallet.address = CLIENT;
    mockWallet.isTestnet = true;
    mockWallet.networkPassphrase = "Test SDF Network ; September 2015";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("useOpenDispute calls the service and confirms", async () => {
    mockOpenDispute.mockResolvedValue({ status: "confirmed", hash: "dispute-hash", ledger: 30 });
    const { result } = renderHook(() => useOpenDispute());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.open("7", 0, HASH, OPEN_AGREEMENT, OPEN_MILESTONE);
    });
    expect(mockOpenDispute).toHaveBeenCalledWith("7", 0, HASH, CONNECTED, OPEN_AGREEMENT, OPEN_MILESTONE);
    expect((returned as { status: string }).status).toBe("confirmed");
  });

  it("useOpenDispute guards wallet, blocks duplicates and exposes errors", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = "";
    const { result } = renderHook(() => useOpenDispute());
    await act(async () => {
      await result.current.open("7", 0, HASH, OPEN_AGREEMENT, OPEN_MILESTONE);
    });
    expect(mockOpenDispute).not.toHaveBeenCalled();
    expect(result.current.error).toContain("Connect a Freighter wallet");

    mockWallet.isConnected = true;
    mockWallet.address = CLIENT;
    mockWallet.isTestnet = false;
    await act(async () => {
      await result.current.open("7", 0, HASH, OPEN_AGREEMENT, OPEN_MILESTONE);
    });
    expect(result.current.error).toContain("Switch Freighter to Stellar Testnet");

    mockWallet.isTestnet = true;
    let resolveDeferred!: (value: Awaited<ReturnType<typeof mockOpenDispute>>) => void;
    const deferred = new Promise<Awaited<ReturnType<typeof mockOpenDispute>>>((resolve) => {
      resolveDeferred = resolve;
    });
    mockOpenDispute.mockReturnValue(deferred as never);
    const fresh = renderHook(() => useOpenDispute());
    let first: Promise<unknown> | undefined;
    act(() => {
      first = fresh.result.current.open("7", 0, HASH, OPEN_AGREEMENT, OPEN_MILESTONE);
    });
    await waitFor(() => expect(fresh.result.current.isSubmitting).toBe(true));
    await act(async () => {
      await fresh.result.current.open("7", 0, HASH, OPEN_AGREEMENT, OPEN_MILESTONE);
    });
    expect(mockOpenDispute).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveDeferred({ status: "pending", hash: "pending-hash", message: "still pending" });
      await first;
    });
    await act(async () => {
      await fresh.result.current.open("7", 0, HASH, OPEN_AGREEMENT, OPEN_MILESTONE);
    });
    expect(mockOpenDispute).toHaveBeenCalledTimes(1);
    expect(fresh.result.current.error).toContain("still pending");

    const rejected = renderHook(() => useOpenDispute());
    mockOpenDispute.mockRejectedValueOnce(new ContractTransactionError("user_rejected", "You rejected the signing request."));
    await act(async () => {
      await rejected.result.current.open("7", 0, HASH, OPEN_AGREEMENT, OPEN_MILESTONE);
    });
    expect(rejected.result.current.errorType).toBe("user_rejected");

    mockOpenDispute.mockResolvedValueOnce({ status: "failed", hash: "failed-hash", ledger: 5, resultCode: "tx_failed", message: "failed" });
    await act(async () => {
      await rejected.result.current.open("7", 0, HASH, OPEN_AGREEMENT, OPEN_MILESTONE);
    });
    expect(rejected.result.current.result?.status).toBe("failed");
  });

  it("useResolveDispute calls the service and exposes errors", async () => {
    mockWallet.address = RESOLVER;
    const outcome = { kind: "Release" as const };
    mockResolveDispute.mockResolvedValueOnce({ status: "confirmed", hash: "resolve-hash", ledger: 31 });
    const { result } = renderHook(() => useResolveDispute());
    await act(async () => {
      await result.current.resolve("7", 0, outcome, RESOLVE_AGREEMENT, RESOLVE_MILESTONE);
    });
    expect(mockResolveDispute).toHaveBeenCalledWith(
      "7",
      0,
      outcome,
      { address: RESOLVER, networkPassphrase: "Test SDF Network ; September 2015" },
      RESOLVE_AGREEMENT,
      RESOLVE_MILESTONE,
    );
    expect(result.current.result?.status).toBe("confirmed");

    mockResolveDispute.mockRejectedValueOnce(new ContractTransactionError("simulation", "simulation failed", { hash: "sim-hash" }));
    await act(async () => {
      await result.current.resolve("7", 0, outcome, RESOLVE_AGREEMENT, RESOLVE_MILESTONE);
    });
    expect(result.current.errorType).toBe("simulation");
    expect(result.current.errorHash).toBe("sim-hash");

    mockWallet.isTestnet = false;
    await act(async () => {
      await result.current.resolve("7", 0, outcome, RESOLVE_AGREEMENT, RESOLVE_MILESTONE);
    });
    expect(result.current.error).toContain("Switch Freighter to Stellar Testnet");
  });
});
