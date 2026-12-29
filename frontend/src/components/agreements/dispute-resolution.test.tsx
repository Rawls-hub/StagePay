import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useResolveDispute } from "@/hooks/use-resolve-dispute";
import { useWallet } from "@/hooks/use-wallet";
import { getDispute } from "@/services/agreement-reads";
import type { Agreement, Dispute, Milestone } from "@/types/agreement";
import { DisputeResolution } from "./dispute-resolution";

vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }));
vi.mock("@/hooks/use-resolve-dispute", () => ({ useResolveDispute: vi.fn() }));
vi.mock("@/services/agreement-reads", () => ({ getDispute: vi.fn() }));

const mockUseWallet = vi.mocked(useWallet);
const mockUseResolveDispute = vi.mocked(useResolveDispute);
const mockGetDispute = vi.mocked(getDispute);

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const RESOLVER = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
const NOW = Math.floor(Date.now() / 1000);

const AGREEMENT: Agreement = {
  id: "7",
  client: CLIENT,
  freelancer: FREELANCER,
  resolver: RESOLVER,
  totalAmount: "10000000",
  totalDeposited: "10000000",
  releasedTotal: "0",
  refundedTotal: "0",
  terminalAmountTotal: "0",
  status: "Active",
  milestoneCount: 1,
  terminalCount: 0,
  openDisputes: 1,
  scopeCount: 0,
  pendingScopeId: null,
  cancelRequester: null,
  createdAt: String(NOW - 500),
  acceptedAt: String(NOW - 400),
};

const MILESTONE: Milestone = {
  amount: "10000000",
  deliverableHash: "cd".repeat(32),
  deadline: String(NOW + 3600),
  status: "Disputed",
  submissionHash: "ab".repeat(32),
  submittedAt: String(NOW - 100),
  revisionCount: 0,
  feedbackHash: null,
  revisionRequestedAt: "0",
};

const DISPUTE: Dispute = {
  opener: CLIENT,
  reasonHash: "ef".repeat(32),
  openedAt: String(NOW - 50),
  resolved: false,
  clientAmount: "0",
  freelancerAmount: "0",
  resolvedAt: "0",
};

function makeWallet(overrides: Record<string, unknown> = {}) {
  return {
    isInstalled: true,
    isConnected: true,
    address: RESOLVER,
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
    ...overrides,
  };
}

function makeResolveHook(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    resolve: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function renderPanel({
  wallet = {},
  hook = {},
  disputeResult = { status: "found", value: DISPUTE },
  disputeReject = null,
}: {
  wallet?: Record<string, unknown>;
  hook?: Record<string, unknown>;
  disputeResult?: unknown;
  disputeReject?: Error | null;
} = {}) {
  const onConfirmed = vi.fn().mockResolvedValue(undefined);
  mockUseWallet.mockReturnValue(makeWallet(wallet) as never);
  const resolve = makeResolveHook(hook);
  mockUseResolveDispute.mockReturnValue(resolve as never);
  if (disputeReject) {
    mockGetDispute.mockRejectedValue(disputeReject);
  } else {
    mockGetDispute.mockResolvedValue(disputeResult as never);
  }
  render(
    <DisputeResolution
      agreement={AGREEMENT}
      milestone={MILESTONE}
      index={0}
      onConfirmed={onConfirmed}
    />,
  );
  return { resolve, onConfirmed };
}

describe("DisputeResolution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDispute.mockResolvedValue({ status: "found", value: DISPUTE });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads and shows dispute details", async () => {
    renderPanel();
    expect(await screen.findByText("Opened by")).toBeTruthy();
    expect(mockGetDispute).toHaveBeenCalledWith("7", 0);
    expect(screen.getByText("Resolved")).toBeTruthy();
    expect(screen.getByText("No")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resolve dispute" })).toBeTruthy();
  });

  it("shows resolver controls only for the stored resolver", async () => {
    renderPanel({ wallet: { address: CLIENT } });
    await screen.findByText("Opened by");
    expect(screen.queryByRole("button", { name: "Resolve dispute" })).toBeNull();
    cleanup();
    renderPanel({ wallet: { address: FREELANCER } });
    await screen.findByText("Opened by");
    expect(screen.queryByRole("button", { name: "Resolve dispute" })).toBeNull();
  });

  it("keeps the resolver form available when dispute details fail to load", async () => {
    renderPanel({ disputeReject: new Error("RPC unavailable") });
    expect(await screen.findByText("RPC unavailable")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resolve dispute" })).toBeTruthy();
  });

  it("resolves with Release and refreshes after confirmation", async () => {
    const { resolve, onConfirmed } = renderPanel({
      hook: {
        resolve: vi.fn().mockResolvedValue({ status: "confirmed", hash: "resolve-hash", ledger: 31 }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Resolve dispute" }));
    await waitFor(() =>
      expect(resolve.resolve).toHaveBeenCalledWith(
        "7",
        0,
        { kind: "Release" },
        AGREEMENT,
        MILESTONE,
      ),
    );
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
  });

  it("validates split amounts and resolves with exact stroops", async () => {
    const { resolve } = renderPanel({
      hook: {
        resolve: vi.fn().mockResolvedValue({ status: "confirmed", hash: "split-hash", ledger: 32 }),
      },
    });
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "Split" } });
    const clientInput = screen.getByLabelText("Client refund amount (XLM)");
    const freelancerInput = screen.getByLabelText("Freelancer payment amount (XLM)");

    fireEvent.change(clientInput, { target: { value: "0.4" } });
    fireEvent.change(freelancerInput, { target: { value: "0.5" } });
    expect(screen.getAllByText(/Split amounts must add up to 1 XLM/).length).toBeGreaterThan(0);
    expect((screen.getByRole("button", { name: "Resolve dispute" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(freelancerInput, { target: { value: "0.6" } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve dispute" }));
    await waitFor(() =>
      expect(resolve.resolve).toHaveBeenCalledWith(
        "7",
        0,
        { kind: "Split", clientAmount: "4000000", freelancerAmount: "6000000" },
        AGREEMENT,
        MILESTONE,
      ),
    );
  });

  it("fills split evenly", async () => {
    renderPanel();
    await screen.findByText("Opened by");
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "Split" } });
    fireEvent.click(screen.getByRole("button", { name: "Split evenly" }));
    expect((screen.getByLabelText("Client refund amount (XLM)") as HTMLInputElement).value).toBe("0.5");
    expect((screen.getByLabelText("Freelancer payment amount (XLM)") as HTMLInputElement).value).toBe("0.5");
  });

  it("shows pending, rejected, failed and confirmed states", async () => {
    renderPanel({
      hook: { result: { status: "pending", hash: "pending-hash", message: "still pending" } },
    });
    await screen.findByText("Opened by");
    expect(screen.getByText("Resolution pending")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Resolve dispute" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();

    renderPanel({
      hook: { error: "You rejected the signing request.", errorType: "user_rejected" },
    });
    await screen.findByText("Opened by");
    expect(screen.getByText("Signature request rejected")).toBeTruthy();
    cleanup();

    renderPanel({
      hook: {
        result: {
          status: "failed",
          hash: "failed-hash",
          ledger: 5,
          resultCode: "tx_failed",
          message: "The transaction failed on-chain.",
        },
      },
    });
    await screen.findByText("Opened by");
    expect(screen.getByText("Resolution failed")).toBeTruthy();
    expect(screen.getByText(/failed-hash/)).toBeTruthy();
    cleanup();

    renderPanel({
      hook: { result: { status: "confirmed", hash: "confirmed-hash", ledger: 32 } },
    });
    await screen.findByText("Opened by");
    expect(screen.getByText("Dispute resolved")).toBeTruthy();
  });
});
