import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockState = {
  isConnected: true,
  address: "GABC",
  network: "Testnet",
  networkPassphrase: "Test SDF Network ; September 2015",
  isAllowed: false,
  disconnectError: undefined as { message?: string } | undefined,
  isAllowedError: undefined as { message?: string } | undefined,
  activeAddress: "GABC",
  activePassphrase: "Test SDF Network ; September 2015",
  activeReadError: undefined as Error | undefined,
  revoked: false,
  revokeAfterCalls: 0,
  allowedCalls: 0,
  revokeAfterMs: 0,
  testStart: 0,
};

type WalletChangeParams = {
  address: string;
  network: string;
  networkPassphrase: string;
  error?: { message?: string };
};

const watcherInstances: { stopped: boolean; cb: ((params: WalletChangeParams) => void) | null }[] = [];

vi.mock("@stellar/varial-sdk", () => {
  class WatchWalletChanges {
    stopped = false;
    cb: ((params: WalletChangeParams) => void) | null = null;
    constructor() {
      watcherInstances.push(this);
    }
    watch(callback: (params: WalletChangeParams) => void) {
      this.cb = callback;
      queueMicrotask(() => {
        if (!this.stopped) {
          callback({
            address: mockState.activeAddress,
            network: mockState.network,
            networkPassphrase: mockState.activePassphrase,
          });
        }
      });
      return {};
    }
    stop() {
      this.stopped = true;
    }
  }

  return {
    isConnected: vi.fn(async () => ({ isConnected: mockState.isConnected })),
    getAddress: vi.fn(async () => {
      if (mockState.activeReadError) throw mockState.activeReadError;
      return { address: mockState.activeAddress };
    }),
    getNetwork: vi.fn(async () => {
      if (mockState.activeReadError) throw mockState.activeReadError;
      return { network: mockState.network, networkPassphrase: mockState.activePassphrase };
    }),
    isAllowed: vi.fn(async () => {
      if (mockState.isAllowedError) {
        return { isAllowed: false, error: mockState.isAllowedError };
      }
      if (mockState.revokeAfterCalls > 0) {
        mockState.allowedCalls = (mockState.allowedCalls ?? 0) + 1;
        if (mockState.allowedCalls <= mockState.revokeAfterCalls) {
          return { isAllowed: true };
        }
        mockState.activeAddress = "";
        return { isAllowed: false };
      }
      if (mockState.revokeAfterMs > 0) {
        if (Date.now() - mockState.testStart < mockState.revokeAfterMs) {
          return { isAllowed: true };
        }
        mockState.activeAddress = "";
        return { isAllowed: false };
      }
      return { isAllowed: mockState.isAllowed };
    }),
    requestAccess: vi.fn(async () => ({ address: mockState.address })),
    disconnect: vi.fn(async () => {
      if (mockState.disconnectError) {
        return { error: mockState.disconnectError };
      }
      mockState.revoked = !mockState.isAllowed;
      if (mockState.revoked) {
        mockState.activeAddress = "";
      }
      return {};
    }),
    WatchWalletChanges,
  };
});

import { WalletProvider, useWallet } from "./use-wallet";

function wrapper({ children }: { children: React.ReactNode }) {
  return <WalletProvider>{children}</WalletProvider>;
}

describe("useWallet", () => {
  beforeEach(() => {
    watcherInstances.length = 0;
    mockState.isConnected = true;
    mockState.address = "GABC";
    mockState.network = "Testnet";
    mockState.networkPassphrase = "Test SDF Network ; September 2015";
    mockState.isAllowed = false;
    mockState.disconnectError = undefined;
    mockState.isAllowedError = undefined;
    mockState.activeAddress = "GABC";
    mockState.activePassphrase = "Test SDF Network ; September 2015";
    mockState.activeReadError = undefined;
    mockState.revoked = false;
    mockState.revokeAfterCalls = 0;
    mockState.allowedCalls = 0;
    mockState.revokeAfterMs = 0;
    mockState.testStart = Date.now();
    vi.clearAllMocks();
  });

  it("connects on initial load", async () => {
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));
    expect(result.current.address).toBe("GABC");
  });

  it("successful disconnect clears wallet state", async () => {
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.address).toBeNull();
    expect(result.current.isDisconnecting).toBe(false);
  });

  it("SDK disconnect failure preserves connected state and error", async () => {
    mockState.disconnectError = { message: "locked" };
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.address).toBe("GABC");
    expect(result.current.error).toBe("locked");
  });

  it("unsupported Freighter disconnect shows manual instructions and keeps the wallet connected", async () => {
    mockState.disconnectError = {
      message:
        "The wallet encountered an internal error. Please try again or contact the wallet if the problem persists.",
    };
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    const beforeCount = watcherInstances.length;

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.error).toBe(
      "StagePay could not disconnect your wallet. Your Freighter version may not support disconnect from an app. Your wallet is still connected in StagePay. To disconnect manually, open Freighter, open Settings, open Connected Apps, find StagePay (localhost:3000), and select Remove. Then reload this page.",
    );
    expect(result.current.isConnected).toBe(true);
    expect(result.current.address).toBe("GABC");
    expect(result.current.isDisconnecting).toBe(false);
    expect(watcherInstances.length).toBeGreaterThan(beforeCount);
    await waitFor(() => expect(result.current.isConnected).toBe(true));
  });

  it("active account mismatch prevents disconnection", async () => {
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));
    mockState.activeAddress = "GDEF";

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.address).toBe("GABC");
    expect(result.current.error).toContain("differs");
  });

  it("network mismatch prevents disconnection", async () => {
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));
    mockState.activePassphrase = "Public Global Stellar Network ; September 2015";

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.address).toBe("GABC");
    expect(result.current.error).toContain("differs");
  });

  it("revocation verification failure preserves connected state", async () => {
    mockState.isAllowed = true;
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.address).toBe("GABC");
    expect(result.current.error).toContain("did not confirm revocation");
  });

  it("watcher resumes after failed disconnection", async () => {
    mockState.disconnectError = { message: "locked" };
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    const beforeCount = watcherInstances.length;

    await act(async () => {
      await result.current.disconnect();
    });

    expect(watcherInstances.length).toBeGreaterThan(beforeCount);
    await waitFor(() => expect(result.current.isConnected).toBe(true));
  });

  it("successful disconnect ignores stale watcher callbacks", async () => {
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    const staleCallback = watcherInstances[watcherInstances.length - 1]?.cb;
    expect(staleCallback).toBeTruthy();

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(false);

    act(() => {
      staleCallback?.({
        address: "GABC",
        network: "Testnet",
        networkPassphrase: "Test SDF Network ; September 2015",
      });
    });

    expect(result.current.isConnected).toBe(false);
  });

  it("successful disconnect after delayed revocation clears wallet state", async () => {
    mockState.isAllowed = true;
    mockState.revokeAfterCalls = 1;
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.address).toBeNull();
    expect(result.current.isDisconnecting).toBe(false);
  });

  it("revocation timeout preserves connected state", async () => {
    mockState.isAllowed = true;
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.address).toBe("GABC");
    expect(result.current.error).toContain("did not confirm revocation");
  });

  it("successful disconnect after multiple polling attempts clears state", async () => {
    mockState.isAllowed = true;
    mockState.revokeAfterCalls = 3;
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.address).toBeNull();
    expect(mockState.allowedCalls).toBeGreaterThan(2);
  });

  it("isFreighterAllowed throwing surfaces the error and preserves state", async () => {
    mockState.isAllowed = true;
    mockState.isAllowedError = { message: "internal failure" };
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.address).toBe("GABC");
    expect(result.current.error).toBe("internal failure");
  });

  it("revocation completing during final interval clears state", async () => {
    mockState.isAllowed = true;
    mockState.revokeAfterMs = 420;
    const { result } = renderHook(() => useWallet(), { wrapper });
    await waitFor(() => expect(result.current.isConnected).toBe(true));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.isConnected).toBe(false);
    expect(result.current.address).toBeNull();
  });
});
