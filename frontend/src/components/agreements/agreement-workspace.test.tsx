import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgreementDiscoveryRecord } from "@/types/agreement";

import { useAgreementWorkspace } from "@/hooks/use-agreement-workspace";
import { useWallet } from "@/hooks/use-wallet";
import { AgreementWorkspace } from "./agreement-workspace";

vi.mock("@/hooks/use-agreement-workspace", () => ({
  useAgreementWorkspace: vi.fn(),
}));

vi.mock("@/hooks/use-wallet", () => ({
  useWallet: vi.fn(),
}));

const mockUseAgreementWorkspace = vi.mocked(useAgreementWorkspace);
const mockUseWallet = vi.mocked(useWallet);

function makeWallet() {
  return {
    isInstalled: false,
    isConnected: false,
    address: null,
    network: null,
    networkPassphrase: null,
    isTestnet: false,
    isConnecting: false,
    isDisconnecting: false,
    error: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    refresh: vi.fn(),
    clearError: vi.fn(),
  };
}

const RECORD: AgreementDiscoveryRecord = {
  id: "7",
  source: "event",
  discoveredAt: "2026-12-26T10:00:00.000Z",
};

function makeWorkspace(overrides: Record<string, unknown> = {}) {
  return {
    records: [],
    lastScannedLedger: null,
    updatedAt: null,
    storageStatus: "empty",
    isLoading: false,
    isSyncing: false,
    isImporting: false,
    isBusy: false,
    error: null,
    lastResult: null,
    rejectedEvents: [],
    isPartial: false,
    load: vi.fn(),
    refresh: vi.fn(),
    sync: vi.fn().mockResolvedValue(null),
    importId: vi.fn().mockResolvedValue(null),
    clearError: vi.fn(),
    ...overrides,
  };
}

describe("AgreementWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAgreementWorkspace.mockReturnValue(makeWorkspace() as never);
    mockUseWallet.mockReturnValue(makeWallet() as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the loading state", () => {
    mockUseAgreementWorkspace.mockReturnValue(
      makeWorkspace({ isLoading: true }) as never,
    );

    render(<AgreementWorkspace />);

    expect(screen.getByText("Loading stored agreements…")).toBeTruthy();
  });

  it("shows the empty state", () => {
    mockUseAgreementWorkspace.mockReturnValue(makeWorkspace() as never);

    render(<AgreementWorkspace />);

    expect(screen.getByText("No agreements yet")).toBeTruthy();
  });

  it("clears the input after a successful import", async () => {
    const importId = vi.fn().mockResolvedValue({
      status: "imported",
      id: "42",
      record: { id: "42", source: "manual", discoveredAt: "2026-12-26T10:00:00.000Z" },
      records: [],
      merged: false,
    });

    mockUseAgreementWorkspace.mockReturnValue(
      makeWorkspace({ importId }) as never,
    );

    render(<AgreementWorkspace />);

    const input = screen.getByLabelText("Import agreement ID");
    fireEvent.change(input, { target: { value: "42" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() => expect(importId).toHaveBeenCalledWith("42"));
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(""));
  });

  it("shows a failed import message", async () => {
    const importId = vi.fn().mockResolvedValue({
      status: "invalid_id",
      message: "bad id",
    });

    mockUseAgreementWorkspace.mockReturnValue(
      makeWorkspace({
        importId,
        error: "bad id",
        lastResult: { status: "invalid_id", message: "bad id" },
      }) as never,
    );

    render(<AgreementWorkspace />);

    const input = screen.getByLabelText("Import agreement ID");
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() => expect(screen.getByText("bad id")).toBeTruthy());
    expect((input as HTMLInputElement).value).toBe("abc");
  });

  it("disables sync and import while busy", () => {
    mockUseAgreementWorkspace.mockReturnValue(
      makeWorkspace({ isBusy: true }) as never,
    );

    render(<AgreementWorkspace />);

    expect(screen.getByRole("button", { name: "Sync" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Import" }).hasAttribute("disabled")).toBe(true);
  });

  it("marks the selected agreement with aria-pressed", () => {
    mockUseAgreementWorkspace.mockReturnValue(
      makeWorkspace({ records: [RECORD] }) as never,
    );

    render(<AgreementWorkspace />);

    const button = screen.getByRole("button", { name: /7/ });
    fireEvent.click(button);

    expect(button.getAttribute("aria-pressed")).toBe("true");
  });
});