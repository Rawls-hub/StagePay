import { beforeEach, describe, expect, it, vi } from "vitest";

const mockState = {
  isConnected: true,
  isConnectedError: undefined as { message?: string } | undefined,
  isConnectedSequence: null as boolean[] | null,
  isConnectedCallCount: 0,
  address: "GABC",
  network: "Testnet",
  networkPassphrase: "Test SDF Network ; September 2015",
  isAllowed: false,
  disconnectError: undefined as { message?: string } | undefined,
  isAllowedError: undefined as { message?: string } | undefined,
  getAddressError: undefined as { message?: string } | undefined,
  getNetworkError: undefined as { message?: string } | undefined,
};

vi.mock("@stellar/varial-sdk", () => ({
  isConnected: vi.fn(async () => {
    mockState.isConnectedCallCount += 1;
    if (mockState.isConnectedError) {
      return { isConnected: false, error: mockState.isConnectedError };
    }
    if (mockState.isConnectedSequence) {
      const index = Math.min(
        mockState.isConnectedCallCount - 1,
        mockState.isConnectedSequence.length - 1,
      );
      return { isConnected: mockState.isConnectedSequence[index] };
    }
    return { isConnected: mockState.isConnected };
  }),
  getAddress: vi.fn(async () => {
    if (mockState.getAddressError) {
      return { address: "", error: mockState.getAddressError };
    }
    return { address: mockState.address };
  }),
  getNetwork: vi.fn(async () => {
    if (mockState.getNetworkError) {
      return { network: "", networkPassphrase: "", error: mockState.getNetworkError };
    }
    return { network: mockState.network, networkPassphrase: mockState.networkPassphrase };
  }),
  isAllowed: vi.fn(async () => {
    if (mockState.isAllowedError) {
      return { isAllowed: false, error: mockState.isAllowedError };
    }
    return { isAllowed: mockState.isAllowed };
  }),
  requestAccess: vi.fn(async () => ({ address: mockState.address })),
  disconnect: vi.fn(async () => {
    if (mockState.disconnectError) {
      return { error: mockState.disconnectError };
    }
    return {};
  }),
  WatchWalletChanges: class {
    watch() {
      return {};
    }
    stop() {}
  },
}));

import {
  disconnectFreighterWallet,
  isFreighterAllowed,
  isFreighterInstalled,
  isSameFreighterWallet,
  readFreighterWallet,
} from "./wallet";

describe("wallet service", () => {
  beforeEach(() => {
    mockState.isConnected = true;
    mockState.isConnectedError = undefined;
    mockState.isConnectedSequence = null;
    mockState.isConnectedCallCount = 0;
    mockState.address = "GABC";
    mockState.network = "Testnet";
    mockState.networkPassphrase = "Test SDF Network ; September 2015";
    mockState.isAllowed = false;
    mockState.disconnectError = undefined;
    mockState.isAllowedError = undefined;
    mockState.getAddressError = undefined;
    mockState.getNetworkError = undefined;
  });

  it("disconnect succeeds when the SDK returns no error", async () => {
    await expect(disconnectFreighterWallet()).resolves.toBeUndefined();
  });

  it("disconnect throws when the SDK returns an error", async () => {
    mockState.disconnectError = { message: "locked" };
    await expect(disconnectFreighterWallet()).rejects.toThrow("locked");
  });

  it("disconnect translates the internal timeout error into a manual disconnect hint", async () => {
    mockState.disconnectError = {
      message:
        "The wallet encountered an internal error. Please try again or contact the wallet if the problem persists.",
    };
    await expect(disconnectFreighterWallet()).rejects.toThrow(
      "StagePay could not disconnect your wallet. Your Freighter version may not support disconnect from an app. Your wallet is still connected in StagePay. To disconnect manually, open Freighter, open Settings, open Connected Apps, find StagePay (localhost:3000), and select Remove. Then reload this page.",
    );
  });

  it("isFreighterAllowed returns the SDK value", async () => {
    mockState.isAllowed = true;
    await expect(isFreighterAllowed()).resolves.toBe(true);
  });

  it("isFreighterAllowed throws when the SDK returns an error", async () => {
    mockState.isAllowedError = { message: "internal" };
    await expect(isFreighterAllowed()).rejects.toThrow("internal");
  });

  it("readFreighterWallet returns null when no address is authorised", async () => {
    mockState.address = "";
    await expect(readFreighterWallet()).resolves.toBeNull();
  });

  it("readFreighterWallet throws on address error", async () => {
    mockState.getAddressError = { message: "address failed" };
    await expect(readFreighterWallet()).rejects.toThrow("address failed");
  });

  it("readFreighterWallet throws on network error", async () => {
    mockState.getNetworkError = { message: "network failed" };
    await expect(readFreighterWallet()).rejects.toThrow("network failed");
  });

  it("isSameFreighterWallet returns true for matching account and network", () => {
    expect(
      isSameFreighterWallet(
        { address: "GABC", networkPassphrase: "Test SDF Network ; September 2015" },
        { address: "GABC", network: "Testnet", networkPassphrase: "Test SDF Network ; September 2015" },
      ),
    ).toBe(true);
  });

  it("isSameFreighterWallet returns false for a different account", () => {
    expect(
      isSameFreighterWallet(
        { address: "GABC", networkPassphrase: "Test SDF Network ; September 2015" },
        { address: "GDEF", network: "Testnet", networkPassphrase: "Test SDF Network ; September 2015" },
      ),
    ).toBe(false);
  });

  it("isSameFreighterWallet returns false for a different network", () => {
    expect(
      isSameFreighterWallet(
        { address: "GABC", networkPassphrase: "Test SDF Network ; September 2015" },
        { address: "GABC", network: "Mainnet", networkPassphrase: "Public Global Stellar Network ; September 2015" },
      ),
    ).toBe(false);
  });
});
describe("Freighter detection", () => {
  beforeEach(() => {
    mockState.isConnected = true;
    mockState.isConnectedError = undefined;
    mockState.isConnectedSequence = null;
    mockState.isConnectedCallCount = 0;
    mockState.address = "GABC";
    mockState.network = "Testnet";
    mockState.networkPassphrase = "Test SDF Network ; September 2015";
    mockState.isAllowed = false;
    mockState.disconnectError = undefined;
    mockState.isAllowedError = undefined;
    mockState.getAddressError = undefined;
    mockState.getNetworkError = undefined;
  });

  it("reports detected when Freighter responds immediately", async () => {
    mockState.isConnected = true;
    await expect(isFreighterInstalled()).resolves.toBe(true);
  });

  it("reports not detected when Freighter never responds", async () => {
    mockState.isConnected = false;
    await expect(isFreighterInstalled()).resolves.toBe(false);
  });

  it("retries when Freighter becomes available after the first check", async () => {
    mockState.isConnectedSequence = [false, true];
    await expect(isFreighterInstalled()).resolves.toBe(true);
    expect(mockState.isConnectedCallCount).toBeGreaterThanOrEqual(2);
  });

  it("throws when Freighter detection returns an error", async () => {
    mockState.isConnectedError = { message: "detection failed" };
    await expect(isFreighterInstalled()).rejects.toThrow("detection failed");
  });
});
