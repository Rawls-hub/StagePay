import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgreementDiscoveryRecord } from "@/types/agreement";

import { useAgreementWorkspace } from "@/hooks/use-agreement-workspace";
import { AgreementWorkspace } from "./agreement-workspace";
import { CreateAgreement } from "./create-agreement";

vi.mock("@/hooks/use-wallet", () => ({
  useWallet: vi.fn(),
}));

vi.mock("@/hooks/use-create-agreement", () => ({
  useCreateAgreement: vi.fn(),
}));

vi.mock("@/services/agreement-storage", () => ({
  loadAgreementDiscovery: vi.fn(),
  getAgreementStorageScope: vi.fn(() => ({
    contractId: "CSCOPE",
    networkPassphrase: "Test SDF Network ; September 2015",
  })),
}));

vi.mock("@/services/agreement-discovery-sync", () => ({
  syncAgreementDiscovery: vi.fn(),
  importAgreementId: vi.fn(),
}));

import { useWallet } from "@/hooks/use-wallet";
import { useCreateAgreement } from "@/hooks/use-create-agreement";
import { loadAgreementDiscovery } from "@/services/agreement-storage";
import { importAgreementId } from "@/services/agreement-discovery-sync";

const mockUseWallet = vi.mocked(useWallet);
const mockUseCreateAgreement = vi.mocked(useCreateAgreement);
const mockLoad = vi.mocked(loadAgreementDiscovery);
const mockImport = vi.mocked(importAgreementId);

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const RESOLVER = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
const HASH = "ab".repeat(32);
const DEADLINE_INPUT = "2026-12-31T12:00";

function makeWallet() {
  return {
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
}

function makeCreate(create: ReturnType<typeof vi.fn>) {
  return {
    isSubmitting: false,
    isCheckingStatus: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    agreementId: null,
    create,
    checkPendingStatus: vi.fn().mockResolvedValue(null),
    recheckPending: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    abandonPending: vi.fn().mockResolvedValue(false),
    isRetainedRecovery: false,
    abandonedHash: null,
    abandonmentNotice: null,
  };
}

function SharedHarness() {
  const workspace = useAgreementWorkspace();
  return (
    <>
      <AgreementWorkspace workspace={workspace} />
      <CreateAgreement workspace={workspace} />
    </>
  );
}

describe("shared agreement workspace regression", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseWallet.mockReturnValue(makeWallet() as never);

    const create = vi.fn().mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 10,
      returnValue: BigInt("7"),
      agreementId: "7",
    });
    mockUseCreateAgreement.mockReturnValue(makeCreate(create) as never);

    mockLoad.mockReturnValue({ status: "empty", data: null, message: "empty" });

    const importedRecord: AgreementDiscoveryRecord = {
      id: "7",
      source: "manual",
      discoveredAt: "2026-12-26T10:00:00.000Z",
    };
    mockImport.mockResolvedValue({
      status: "imported",
      id: "7",
      record: importedRecord,
      records: [importedRecord],
      merged: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("updates the Agreements list after an import through Create Agreement without reload", async () => {
    const importedRecord: AgreementDiscoveryRecord = {
      id: "7",
      source: "manual",
      discoveredAt: "2026-12-26T10:00:00.000Z",
    };
    mockLoad
      .mockReturnValueOnce({ status: "empty", data: null, message: "empty" })
      .mockReturnValue({
        status: "ok",
        data: {
          version: 1 as const,
          contractId: "CSCOPE",
          networkPassphrase: "Test SDF Network ; September 2015",
          agreements: [importedRecord],
          lastScannedLedger: null,
          updatedAt: "2026-12-26T10:00:00.000Z",
        },
        rejectedRecords: 0,
      });

    render(<SharedHarness />);

    fireEvent.change(screen.getByLabelText("Freelancer address"), {
      target: { value: FREELANCER },
    });
    fireEvent.change(screen.getByLabelText("Resolver address"), {
      target: { value: RESOLVER },
    });
    fireEvent.change(screen.getByLabelText("Total amount (XLM)"), {
      target: { value: "100.1234567" },
    });
    fireEvent.change(screen.getByLabelText("Amount (XLM)"), {
      target: { value: "100.1234567" },
    });
    fireEvent.change(screen.getByLabelText("Deadline"), {
      target: { value: DEADLINE_INPUT },
    });
    fireEvent.change(screen.getByLabelText("Deliverable hash (64 hex characters)"), {
      target: { value: HASH },
    });

    fireEvent.click(screen.getByRole("button", { name: "Create agreement" }));

    await waitFor(() => expect(mockImport).toHaveBeenCalledWith("7"));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /7/ })).toBeTruthy();
    });
  });
});