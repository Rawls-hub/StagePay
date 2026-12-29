import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Agreement, Milestone } from "@/types/agreement";

import { useAcceptAgreement } from "@/hooks/use-accept-agreement";
import { useAgreementAccounting } from "@/hooks/use-agreement-accounting";
import { useAgreementDetails } from "@/hooks/use-agreement-details";
import { useFundAgreement } from "@/hooks/use-fund-agreement";
import { useWallet } from "@/hooks/use-wallet";
import { AgreementDetail } from "./agreement-detail";

vi.mock("@/hooks/use-agreement-details", () => ({
  useAgreementDetails: vi.fn(),
}));

vi.mock("@/hooks/use-agreement-accounting", () => ({
  useAgreementAccounting: vi.fn(),
}));

vi.mock("@/hooks/use-wallet", () => ({
  useWallet: vi.fn(),
}));

vi.mock("@/hooks/use-accept-agreement", () => ({
  useAcceptAgreement: vi.fn(),
}));

vi.mock("@/hooks/use-fund-agreement", () => ({
  useFundAgreement: vi.fn(),
}));

const mockUseAgreementDetails = vi.mocked(useAgreementDetails);
const mockUseAgreementAccounting = vi.mocked(useAgreementAccounting);
const mockUseWallet = vi.mocked(useWallet);
const mockUseAcceptAgreement = vi.mocked(useAcceptAgreement);
const mockUseFundAgreement = vi.mocked(useFundAgreement);

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const AGREEMENT: Agreement = {
  id: "7",
  client: CLIENT,
  freelancer: FREELANCER,
  resolver: "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO",
  totalAmount: "10000000",
  totalDeposited: "5000000",
  releasedTotal: "1000000",
  refundedTotal: "0",
  terminalAmountTotal: "0",
  status: "Active",
  milestoneCount: 1,
  terminalCount: 0,
  openDisputes: 0,
  scopeCount: 0,
  pendingScopeId: null,
  cancelRequester: null,
  createdAt: "1700000000",
  acceptedAt: "1700000100",
};

const CREATED_AGREEMENT: Agreement = {
  ...AGREEMENT,
  status: "Created",
  totalDeposited: "0",
  releasedTotal: "0",
  acceptedAt: "0",
};

const ACCEPTED_AGREEMENT: Agreement = {
  ...CREATED_AGREEMENT,
  status: "Accepted",
  acceptedAt: "1700000100",
};

const MILESTONE: Milestone = {
  amount: "5000000",
  deliverableHash: "cd".repeat(32),
  deadline: "1702592000",
  status: "Submitted",
  submissionHash: "ab".repeat(32),
  submittedAt: "1700000200",
  revisionCount: 1,
  feedbackHash: null,
  revisionRequestedAt: "0",
};

function makeDetails(overrides: Record<string, unknown> = {}) {
  return {
    status: "idle",
    agreement: null,
    milestones: [],
    error: null,
    isLoading: false,
    refresh: vi.fn(),
    ...overrides,
  };
}

function makeAccountingState(overrides: Record<string, unknown> = {}) {
  return {
    accounting: null,
    error: null,
    isLoading: false,
    refresh: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeWallet(overrides: Record<string, unknown> = {}) {
  return {
    isInstalled: true,
    isConnected: true,
    address: FREELANCER,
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

function makeAccept(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    accept: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function makeFund(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    accounting: null,
    error: null,
    errorType: null,
    errorHash: null,
    fund: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function renderCreated(
  agreementOverrides: Partial<Agreement> = {},
  walletOverrides: Record<string, unknown> = {},
  acceptOverrides: Record<string, unknown> = {},
  detailsOverrides: Record<string, unknown> = {},
) {
  const refresh = vi.fn().mockResolvedValue(undefined);
  mockUseAgreementDetails.mockReturnValue(
    makeDetails({
      status: "success",
      agreement: { ...CREATED_AGREEMENT, ...agreementOverrides },
      milestones: [MILESTONE],
      refresh,
      ...detailsOverrides,
    }) as never,
  );
  mockUseWallet.mockReturnValue(makeWallet(walletOverrides) as never);
  const accept = makeAccept(acceptOverrides);
  mockUseAcceptAgreement.mockReturnValue(accept as never);
  mockUseFundAgreement.mockReturnValue(makeFund() as never);
  render(<AgreementDetail selectedId="7" />);
  return { accept, refresh };
}

function renderFunding(
  agreementOverrides: Partial<Agreement> = {},
  walletOverrides: Record<string, unknown> = {},
  fundOverrides: Record<string, unknown> = {},
) {
  const refresh = vi.fn().mockResolvedValue(undefined);
  mockUseAgreementDetails.mockReturnValue(
    makeDetails({
      status: "success",
      agreement: { ...ACCEPTED_AGREEMENT, ...agreementOverrides },
      milestones: [MILESTONE],
      refresh,
    }) as never,
  );
  mockUseWallet.mockReturnValue(
    makeWallet({ address: CLIENT, ...walletOverrides }) as never,
  );
  mockUseAcceptAgreement.mockReturnValue(makeAccept() as never);
  const fund = makeFund(fundOverrides);
  mockUseFundAgreement.mockReturnValue(fund as never);
  render(<AgreementDetail selectedId="7" />);
  return { fund, refresh };
}

describe("AgreementDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseWallet.mockReturnValue(makeWallet({ address: CLIENT }) as never);
    mockUseAcceptAgreement.mockReturnValue(makeAccept() as never);
    mockUseFundAgreement.mockReturnValue(makeFund() as never);
    mockUseAgreementAccounting.mockReturnValue(makeAccountingState() as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the idle state when no agreement is selected", () => {
    mockUseAgreementDetails.mockReturnValue(makeDetails() as never);

    render(<AgreementDetail selectedId={null} />);

    expect(screen.getByText("Select an agreement")).toBeTruthy();
  });

  it("shows the loading state", () => {
    mockUseAgreementDetails.mockReturnValue(
      makeDetails({ status: "loading", isLoading: true }) as never,
    );

    render(<AgreementDetail selectedId="7" />);

    expect(screen.getByText("Loading agreement…")).toBeTruthy();
  });

  it("shows the not-found state", () => {
    mockUseAgreementDetails.mockReturnValue(
      makeDetails({ status: "not_found" }) as never,
    );

    render(<AgreementDetail selectedId="7" />);

    expect(screen.getByText("Agreement not found")).toBeTruthy();
  });

  it("shows the error state", () => {
    mockUseAgreementDetails.mockReturnValue(
      makeDetails({ status: "error", error: "rpc failed" }) as never,
    );

    render(<AgreementDetail selectedId="7" />);

    expect(screen.getByText("Could not load agreement")).toBeTruthy();
    expect(screen.getByText("rpc failed")).toBeTruthy();
  });

  it("displays agreement and milestone data", () => {
    mockUseAgreementDetails.mockReturnValue(
      makeDetails({
        status: "success",
        agreement: AGREEMENT,
        milestones: [MILESTONE],
      }) as never,
    );

    render(<AgreementDetail selectedId="7" />);

    expect(screen.getByText("Agreement 7")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getAllByText("1 XLM").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Submitted")).toHaveLength(2);
    expect(screen.getByText("Milestone 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept agreement" })).toBeNull();
  });

  describe("Accept Agreement eligibility", () => {
    it("shows the action for a Created agreement and the connected freelancer on Testnet", () => {
      renderCreated();

      expect(
        screen.getByRole("button", { name: "Accept agreement" }),
      ).toBeTruthy();
      expect(screen.getByText("Freelancer acceptance")).toBeTruthy();
    });

    it("hides the action when the agreement is not Created", () => {
      for (const status of ["Accepted", "Active", "Completed", "Cancelled"] as const) {
        mockUseAgreementDetails.mockReset();
        mockUseWallet.mockReset();
        mockUseAcceptAgreement.mockReset();
        mockUseFundAgreement.mockReset();
        renderCreated({ status });
        expect(screen.queryByRole("button", { name: "Accept agreement" })).toBeNull();
        document.body.innerHTML = "";
        mockUseWallet.mockReturnValue(makeWallet() as never);
        mockUseAcceptAgreement.mockReturnValue(makeAccept() as never);
        mockUseFundAgreement.mockReturnValue(makeFund() as never);
      }
    });

    it("hides the action when the connected wallet is not the stored freelancer", () => {
      renderCreated({}, { address: CLIENT });
      expect(screen.queryByRole("button", { name: "Accept agreement" })).toBeNull();
    });

    it("hides the action when the wallet is disconnected", () => {
      renderCreated({}, { isConnected: false, address: null });
      expect(screen.queryByRole("button", { name: "Accept agreement" })).toBeNull();
    });

    it("hides the action when the wallet is not on Testnet", () => {
      renderCreated({}, { isTestnet: false });
      expect(screen.queryByRole("button", { name: "Accept agreement" })).toBeNull();
    });
  });

  describe("Accept Agreement action", () => {
    it("submits the agreement ID and refreshes details after confirmation", async () => {
      const { accept, refresh } = renderCreated(
        {},
        {},
        {
          accept: vi.fn().mockResolvedValue({
            status: "confirmed",
            hash: "confirmed-hash",
            ledger: 12,
          }),
        },
      );

      fireEvent.click(screen.getByRole("button", { name: "Accept agreement" }));

      await waitFor(() => expect(accept.accept).toHaveBeenCalledWith("7"));
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    });

    it("disables the button while submitting", () => {
      renderCreated({}, {}, { isSubmitting: true });
      const button = screen.getByRole("button", {
        name: "Accepting agreement…",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    it("disables the button while an acceptance transaction is pending", () => {
      renderCreated(
        {},
        {},
        {
          result: {
            status: "pending",
            hash: "pending-hash",
            message: "still pending",
          },
        },
      );
      const button = screen.getByRole("button", {
        name: "Accept agreement",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(screen.getByText("Acceptance pending")).toBeTruthy();
      expect(screen.getByText(/pending-hash/)).toBeTruthy();
    });

    it("shows a rejected signing request and does not refresh", async () => {
      const { accept, refresh } = renderCreated(
        {},
        {},
        {
          error: "You rejected the signing request. No transaction was submitted.",
          errorType: "user_rejected",
          errorHash: null,
        },
      );
      fireEvent.click(screen.getByRole("button", { name: "Accept agreement" }));
      await waitFor(() => expect(accept.accept).toHaveBeenCalledTimes(1));
      expect(screen.getByText("Signature request rejected")).toBeTruthy();
      expect(
        screen.getByText(
          "You rejected the signing request. No transaction was submitted.",
        ),
      ).toBeTruthy();
      expect(refresh).not.toHaveBeenCalled();
    });

    it("shows a failed on-chain transaction with its hash", () => {
      renderCreated(
        {},
        {},
        {
          result: {
            status: "failed",
            hash: "failed-hash",
            ledger: 5,
            resultCode: "tx_failed",
            message: "The transaction failed on-chain.",
          },
        },
      );
      expect(screen.getByText("Acceptance failed")).toBeTruthy();
      expect(screen.getByText(/failed-hash/)).toBeTruthy();
    });

    it("shows simulation errors with type and hash", () => {
      renderCreated(
        {},
        {},
        {
          error: "simulation failed",
          errorType: "simulation",
          errorHash: "simulation-hash",
        },
      );
      expect(screen.getByText("Simulation error")).toBeTruthy();
      expect(screen.getByText(/simulation-hash/)).toBeTruthy();
    });

    it("shows a confirmed acceptance card", () => {
      renderCreated(
        {},
        {},
        {
          result: {
            status: "confirmed",
            hash: "confirmed-hash",
            ledger: 12,
          },
        },
      );
      expect(screen.getByText("Agreement accepted")).toBeTruthy();
      expect(screen.getByText(/confirmed-hash/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Accept agreement" })).toBeNull();
    });
  });

  describe("Fund Agreement eligibility and summary", () => {
    it("shows the form for an Accepted agreement and the connected client on Testnet", () => {
      renderFunding();

      expect(screen.getByText("Fund escrow")).toBeTruthy();
      expect(screen.getByLabelText("Funding amount (XLM)")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Fund agreement" })).toBeTruthy();
    });

    it("shows total, deposited and remaining amounts", () => {
      renderFunding({ totalDeposited: "4000000" });

      expect(screen.getByText("Total agreement amount")).toBeTruthy();
      expect(screen.getByText("Amount deposited")).toBeTruthy();
      expect(screen.getByText("Remaining to fund")).toBeTruthy();
      expect(screen.getAllByText("1 XLM").length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText("0.4 XLM").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("0.6 XLM")).toBeTruthy();
    });

    it("hides the form for Created, Completed and Cancelled agreements", () => {
      for (const status of ["Created", "Completed", "Cancelled"] as const) {
        document.body.innerHTML = "";
        mockUseAgreementDetails.mockReset();
        mockUseWallet.mockReset();
        mockUseAcceptAgreement.mockReset();
        mockUseFundAgreement.mockReset();
        renderFunding({ status });
        expect(screen.queryByText("Fund escrow")).toBeNull();
      }
    });

    it("hides the form when the wallet is not the stored client", () => {
      renderFunding({}, { address: FREELANCER });
      expect(screen.queryByText("Fund escrow")).toBeNull();
    });

    it("hides the form when the wallet is disconnected or not on Testnet", () => {
      renderFunding({}, { isConnected: false, address: null });
      expect(screen.queryByText("Fund escrow")).toBeNull();
      document.body.innerHTML = "";
      mockUseAgreementDetails.mockReset();
      mockUseWallet.mockReset();
      mockUseAcceptAgreement.mockReset();
      mockUseFundAgreement.mockReset();
      renderFunding({}, { isTestnet: false });
      expect(screen.queryByText("Fund escrow")).toBeNull();
    });

    it("shows a fully funded Active agreement with disabled controls", () => {
      renderFunding({
        status: "Active",
        totalDeposited: "10000000",
      });
      expect(screen.getByText("This agreement is fully funded.")).toBeTruthy();
      const button = screen.getByRole("button", {
        name: "Fund agreement",
      }) as HTMLButtonElement;
      const remaining = screen.getByRole("button", {
        name: "Fund remaining",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(remaining.disabled).toBe(true);
    });
  });

  describe("Fund Agreement action", () => {
    it("submits a partial funding amount in exact stroops and refreshes details", async () => {
      const { fund, refresh } = renderFunding(
        { totalDeposited: "4000000" },
        {},
        {
          fund: vi.fn().mockResolvedValue({
            status: "confirmed",
            hash: "fund-hash",
            ledger: 20,
          }),
        },
      );

      fireEvent.change(screen.getByLabelText("Funding amount (XLM)"), {
        target: { value: "0.5" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Fund agreement" }));

      await waitFor(() =>
        expect(fund.fund).toHaveBeenCalledWith(
          "7",
          "5000000",
          expect.objectContaining({
            status: "Accepted",
            client: CLIENT,
            totalAmount: "10000000",
            totalDeposited: "4000000",
          }),
        ),
      );
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    });

    it("fills and submits the exact remaining balance for full funding", async () => {
      const { fund } = renderFunding(
        { totalDeposited: "2500000" },
        {},
        {
          fund: vi.fn().mockResolvedValue({
            status: "confirmed",
            hash: "full-hash",
            ledger: 21,
          }),
        },
      );

      fireEvent.click(screen.getByRole("button", { name: "Fund remaining" }));
      const input = screen.getByLabelText(
        "Funding amount (XLM)",
      ) as HTMLInputElement;
      expect(input.value).toBe("0.75");

      fireEvent.click(screen.getByRole("button", { name: "Fund agreement" }));
      await waitFor(() =>
        expect(fund.fund).toHaveBeenCalledWith(
          "7",
          "7500000",
          expect.any(Object),
        ),
      );
    });

    it("rejects zero, malformed and over-remaining amounts before submission", () => {
      const { fund } = renderFunding({ totalDeposited: "4000000" });
      const input = screen.getByLabelText("Funding amount (XLM)");
      const button = screen.getByRole("button", {
        name: "Fund agreement",
      }) as HTMLButtonElement;

      fireEvent.change(input, { target: { value: "0" } });
      expect(screen.getByText("Amount must be greater than zero.")).toBeTruthy();
      expect(button.disabled).toBe(true);

      fireEvent.change(input, { target: { value: "abc" } });
      expect(screen.getByText("Enter a valid XLM amount.")).toBeTruthy();
      expect(button.disabled).toBe(true);

      fireEvent.change(input, { target: { value: "1.12345678" } });
      expect(screen.getByText("Use at most 7 decimal places.")).toBeTruthy();
      expect(button.disabled).toBe(true);

      fireEvent.change(input, { target: { value: "0.61" } });
      expect(
        screen.getByText("Amount cannot exceed the remaining balance (0.6 XLM)."),
      ).toBeTruthy();
      expect(button.disabled).toBe(true);

      fireEvent.click(button);
      expect(fund.fund).not.toHaveBeenCalled();
    });

    it("disables the button while submitting or pending", () => {
      renderFunding({}, {}, { isSubmitting: true });
      const button = screen.getByRole("button", {
        name: "Funding agreement…",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    it("shows a pending funding transaction and keeps the action disabled", () => {
      renderFunding(
        {},
        {},
        {
          result: {
            status: "pending",
            hash: "pending-hash",
            message: "still pending",
          },
        },
      );
      expect(screen.getByText("Funding pending")).toBeTruthy();
      expect(screen.getByText(/pending-hash/)).toBeTruthy();
      const button = screen.getByRole("button", {
        name: "Fund agreement",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    it("shows a rejected signing request without refreshing", () => {
      const { refresh } = renderFunding(
        {},
        {},
        {
          error: "You rejected the signing request. No transaction was submitted.",
          errorType: "user_rejected",
        },
      );
      expect(screen.getByText("Signature request rejected")).toBeTruthy();
      expect(
        screen.getByText(
          "You rejected the signing request. No transaction was submitted.",
        ),
      ).toBeTruthy();
      expect(refresh).not.toHaveBeenCalled();
    });

    it("shows a failed funding transaction with its hash", () => {
      renderFunding(
        {},
        {},
        {
          result: {
            status: "failed",
            hash: "failed-hash",
            ledger: 5,
            resultCode: "tx_failed",
            message: "The transaction failed on-chain.",
          },
        },
      );
      expect(screen.getByText("Funding failed")).toBeTruthy();
      expect(screen.getByText(/failed-hash/)).toBeTruthy();
    });

    it("shows a confirmed funding card with refreshed accounting", () => {
      renderFunding(
        {},
        {},
        {
          result: {
            status: "confirmed",
            hash: "confirmed-hash",
            ledger: 20,
          },
          accounting: {
            totalAmount: "10000000",
            totalDeposited: "4000000",
            releasedTotal: "0",
            refundedTotal: "0",
            escrowBalance: "4000000",
            contractTokenBalance: "4000000",
            outstandingObligations: "10000000",
          },
        },
      );
      expect(screen.getByText("Funding confirmed")).toBeTruthy();
      expect(screen.getByText(/confirmed-hash/)).toBeTruthy();
      expect(screen.getAllByText("Escrow balance").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Outstanding obligations")).toBeTruthy();
    });
  });

  describe("always-visible accounting", () => {
    it("shows accounting values for any loaded agreement", () => {
      mockUseAgreementDetails.mockReturnValue(
        makeDetails({
          status: "success",
          agreement: AGREEMENT,
          milestones: [MILESTONE],
        }) as never,
      );
      mockUseAgreementAccounting.mockReturnValue(
        makeAccountingState({
          accounting: {
            totalAmount: "10000000",
            totalDeposited: "5000000",
            releasedTotal: "1000000",
            refundedTotal: "0",
            escrowBalance: "4000000",
            contractTokenBalance: "4000000",
            outstandingObligations: "9000000",
            terminalAmountTotal: "0",
          },
        }) as never,
      );

      render(<AgreementDetail selectedId="7" />);
      expect(screen.getByText("Escrow accounting")).toBeTruthy();
      expect(screen.getByText(/0\.4 XLM/)).toBeTruthy();
      expect(screen.getByText("Released total")).toBeTruthy();
      expect(screen.getByText("Outstanding obligations")).toBeTruthy();
    });

    it("shows accounting load errors without hiding agreement details", () => {
      mockUseAgreementDetails.mockReturnValue(
        makeDetails({
          status: "success",
          agreement: AGREEMENT,
          milestones: [MILESTONE],
        }) as never,
      );
      mockUseAgreementAccounting.mockReturnValue(
        makeAccountingState({ error: "RPC unavailable" }) as never,
      );

      render(<AgreementDetail selectedId="7" />);
      expect(screen.getByText(/Escrow accounting could not be loaded/)).toBeTruthy();
      expect(screen.getAllByText("Milestones").length).toBeGreaterThan(0);
    });
  });
});
