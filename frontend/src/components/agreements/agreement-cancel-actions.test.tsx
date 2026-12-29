import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCancelAgreement } from "@/hooks/use-cancel-agreement";
import { useWallet } from "@/hooks/use-wallet";
import type { Agreement, Milestone } from "@/types/agreement";
import { AgreementCancelActions } from "./agreement-cancel-actions";

vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }));
vi.mock("@/hooks/use-cancel-agreement", () => ({ useCancelAgreement: vi.fn() }));

const mockUseWallet = vi.mocked(useWallet);
const mockUseCancelAgreement = vi.mocked(useCancelAgreement);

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
  openDisputes: 0,
  scopeCount: 0,
  pendingScopeId: null,
  cancelRequester: null,
  createdAt: String(NOW - 500),
  acceptedAt: String(NOW - 400),
};

const PENDING_MILESTONE: Milestone = {
  amount: "10000000",
  deliverableHash: "cd".repeat(32),
  deadline: String(NOW + 3600),
  status: "Pending",
  submissionHash: null,
  submittedAt: "0",
  revisionCount: 0,
  feedbackHash: null,
  revisionRequestedAt: "0",
};

function makeWallet(overrides: Record<string, unknown> = {}) {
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
    ...overrides,
  };
}

function makeCancelHook(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    run: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function renderCancel({
  agreement = AGREEMENT,
  milestones = [PENDING_MILESTONE],
  wallet = {},
  hook = {},
}: {
  agreement?: Agreement;
  milestones?: Milestone[];
  wallet?: Record<string, unknown>;
  hook?: Record<string, unknown>;
} = {}) {
  const onConfirmed = vi.fn().mockResolvedValue(undefined);
  mockUseWallet.mockReturnValue(makeWallet(wallet) as never);
  const cancel = makeCancelHook(hook);
  mockUseCancelAgreement.mockReturnValue(cancel as never);
  render(
    <AgreementCancelActions
      agreement={agreement}
      milestones={milestones}
      onConfirmed={onConfirmed}
    />,
  );
  return { cancel, onConfirmed };
}

describe("AgreementCancelActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows direct cancellation in Created and Accepted for either party", () => {
    for (const status of ["Created", "Accepted"] as const) {
      for (const address of [CLIENT, FREELANCER]) {
        renderCancel({ agreement: { ...AGREEMENT, status }, wallet: { address } });
        expect(screen.getByRole("button", { name: "Cancel agreement" })).toBeTruthy();
        document.body.innerHTML = "";
      }
    }
  });

  it("shows request cancellation only when all milestones are Pending and no dispute is open", () => {
    renderCancel();
    expect(screen.getByRole("button", { name: "Request cancellation" })).toBeTruthy();
    document.body.innerHTML = "";

    renderCancel({ milestones: [{ ...PENDING_MILESTONE, status: "Submitted" }] });
    expect(screen.queryByRole("button", { name: "Request cancellation" })).toBeNull();
    document.body.innerHTML = "";

    renderCancel({ agreement: { ...AGREEMENT, openDisputes: 1 } });
    expect(screen.queryByRole("button", { name: "Request cancellation" })).toBeNull();
    document.body.innerHTML = "";

    renderCancel({ wallet: { address: RESOLVER } });
    expect(screen.queryByRole("button", { name: "Request cancellation" })).toBeNull();
    document.body.innerHTML = "";

    renderCancel({ wallet: { isTestnet: false } });
    expect(screen.queryByRole("button", { name: "Request cancellation" })).toBeNull();
  });

  it("shows withdraw for the requester and approve for the other party", () => {
    renderCancel({
      agreement: { ...AGREEMENT, cancelRequester: CLIENT },
      wallet: { address: CLIENT },
    });
    expect(screen.getByRole("button", { name: "Withdraw cancellation request" })).toBeTruthy();
    document.body.innerHTML = "";

    renderCancel({
      agreement: { ...AGREEMENT, cancelRequester: CLIENT },
      wallet: { address: FREELANCER },
    });
    expect(screen.getByRole("button", { name: "Approve cancellation" })).toBeTruthy();
  });

  it("runs the selected action with exact arguments and refreshes after confirmation", async () => {
    const { cancel, onConfirmed } = renderCancel({
      hook: {
        run: vi.fn().mockResolvedValue({ status: "confirmed", hash: "cancel-hash", ledger: 21 }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Request cancellation" }));
    await waitFor(() =>
      expect(cancel.run).toHaveBeenCalledWith("request", "7", AGREEMENT, [PENDING_MILESTONE]),
    );
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
  });

  it("runs approve with the other party and refreshes", async () => {
    const { cancel, onConfirmed } = renderCancel({
      agreement: { ...AGREEMENT, cancelRequester: CLIENT },
      wallet: { address: FREELANCER },
      hook: {
        run: vi.fn().mockResolvedValue({ status: "confirmed", hash: "approve-cancel-hash", ledger: 22 }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve cancellation" }));
    await waitFor(() =>
      expect(cancel.run).toHaveBeenCalledWith(
        "approve",
        "7",
        { ...AGREEMENT, cancelRequester: CLIENT },
        [PENDING_MILESTONE],
      ),
    );
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
  });

  it("shows pending, rejected signing, failed and confirmed states", () => {
    renderCancel({
      hook: { result: { status: "pending", hash: "pending-hash", message: "still pending" } },
    });
    expect(screen.getByText("Cancellation pending")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Request cancellation" }) as HTMLButtonElement).disabled).toBe(true);
    document.body.innerHTML = "";

    renderCancel({
      hook: { error: "You rejected the signing request.", errorType: "user_rejected" },
    });
    expect(screen.getByText("Signature request rejected")).toBeTruthy();
    document.body.innerHTML = "";

    renderCancel({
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
    expect(screen.getByText("Cancellation failed")).toBeTruthy();
    expect(screen.getByText(/failed-hash/)).toBeTruthy();
    document.body.innerHTML = "";

    renderCancel({
      hook: { result: { status: "confirmed", hash: "confirmed-hash", ledger: 22 } },
    });
    expect(screen.getByText("Agreement cancelled")).toBeTruthy();
    expect(screen.getByText(/confirmed-hash/)).toBeTruthy();
  });
});
