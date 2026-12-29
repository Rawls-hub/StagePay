import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useApproveMilestone } from "@/hooks/use-approve-milestone";
import { useClaimAutoRelease } from "@/hooks/use-claim-auto-release";
import { useOpenDispute } from "@/hooks/use-open-dispute";
import { useRefundExpiredMilestone } from "@/hooks/use-refund-expired-milestone";
import { useRequestRevision } from "@/hooks/use-request-revision";
import { useSubmitMilestone } from "@/hooks/use-submit-milestone";
import { useWallet } from "@/hooks/use-wallet";
import type { Agreement, Milestone } from "@/types/agreement";
import { MilestoneActions } from "./milestone-actions";

vi.mock("@/hooks/use-wallet", () => ({ useWallet: vi.fn() }));
vi.mock("@/hooks/use-submit-milestone", () => ({ useSubmitMilestone: vi.fn() }));
vi.mock("@/hooks/use-request-revision", () => ({ useRequestRevision: vi.fn() }));
vi.mock("@/hooks/use-approve-milestone", () => ({ useApproveMilestone: vi.fn() }));
vi.mock("@/hooks/use-claim-auto-release", () => ({ useClaimAutoRelease: vi.fn() }));
vi.mock("@/hooks/use-open-dispute", () => ({ useOpenDispute: vi.fn() }));
vi.mock("@/hooks/use-refund-expired-milestone", () => ({
  useRefundExpiredMilestone: vi.fn(),
}));

const mockUseWallet = vi.mocked(useWallet);
const mockUseSubmitMilestone = vi.mocked(useSubmitMilestone);
const mockUseRequestRevision = vi.mocked(useRequestRevision);
const mockUseApproveMilestone = vi.mocked(useApproveMilestone);
const mockUseClaimAutoRelease = vi.mocked(useClaimAutoRelease);
const mockUseOpenDispute = vi.mocked(useOpenDispute);
const mockUseRefundExpiredMilestone = vi.mocked(useRefundExpiredMilestone);

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const RESOLVER = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
const HASH = "ab".repeat(32);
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

const SUBMITTED_MILESTONE: Milestone = {
  ...PENDING_MILESTONE,
  status: "Submitted",
  submissionHash: HASH,
  submittedAt: String(NOW - 100),
};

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

function makeSubmitHook(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    submit: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function makeRevisionHook(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    requestRevision: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function makeApprovalHook(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    approve: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function makeAutoReleaseHook(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    claim: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function makeRefundHook(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    refund: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function makeOpenDisputeHook(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    open: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    ...overrides,
  };
}

function renderActions({
  agreement = AGREEMENT,
  milestone = PENDING_MILESTONE,
  index = 0,
  wallet = {},
  submitHook = {},
  revisionHook = {},
  approvalHook = {},
  autoReleaseHook = {},
  refundHook = {},
  openDisputeHook = {},
}: {
  agreement?: Agreement;
  milestone?: Milestone;
  index?: number;
  wallet?: Record<string, unknown>;
  submitHook?: Record<string, unknown>;
  revisionHook?: Record<string, unknown>;
  approvalHook?: Record<string, unknown>;
  autoReleaseHook?: Record<string, unknown>;
  refundHook?: Record<string, unknown>;
  openDisputeHook?: Record<string, unknown>;
} = {}) {
  const onConfirmed = vi.fn().mockResolvedValue(undefined);
  mockUseWallet.mockReturnValue(makeWallet(wallet) as never);
  const submit = makeSubmitHook(submitHook);
  const revision = makeRevisionHook(revisionHook);
  const approval = makeApprovalHook(approvalHook);
  const autoRelease = makeAutoReleaseHook(autoReleaseHook);
  const refund = makeRefundHook(refundHook);
  const openDispute = makeOpenDisputeHook(openDisputeHook);
  mockUseSubmitMilestone.mockReturnValue(submit as never);
  mockUseRequestRevision.mockReturnValue(revision as never);
  mockUseApproveMilestone.mockReturnValue(approval as never);
  mockUseClaimAutoRelease.mockReturnValue(autoRelease as never);
  mockUseRefundExpiredMilestone.mockReturnValue(refund as never);
  mockUseOpenDispute.mockReturnValue(openDispute as never);
  render(
    <MilestoneActions
      agreement={agreement}
      milestone={milestone}
      index={index}
      onConfirmed={onConfirmed}
    />,
  );
  return { submit, revision, approval, autoRelease, refund, openDispute, onConfirmed };
}

describe("MilestoneActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("submission", () => {
    it("shows the submit form for the freelancer on an Active Pending milestone", () => {
      renderActions();
      expect(screen.getByRole("button", { name: "Submit milestone" })).toBeTruthy();
      expect(
        screen.getByLabelText("Submission hash (64 hex characters)"),
      ).toBeTruthy();
      expect(screen.queryByText("Request a revision")).toBeNull();
    });

    it("hides the form for non-freelancer, wrong status or passed deadline", () => {
      renderActions({ wallet: { address: CLIENT } });
      expect(screen.queryByText("Submit milestone")).toBeNull();
      document.body.innerHTML = "";

      renderActions({ agreement: { ...AGREEMENT, status: "Accepted" } });
      expect(screen.queryByText("Submit milestone")).toBeNull();
      document.body.innerHTML = "";

      renderActions({
        milestone: { ...PENDING_MILESTONE, deadline: String(NOW - 1) },
      });
      expect(screen.queryByText("Submit milestone")).toBeNull();
      document.body.innerHTML = "";

      renderActions({ wallet: { isConnected: false, address: null } });
      expect(screen.queryByText("Submit milestone")).toBeNull();
      document.body.innerHTML = "";

      renderActions({ wallet: { isTestnet: false } });
      expect(screen.queryByText("Submit milestone")).toBeNull();
    });

    it("shows resubmission controls for a RevisionRequested milestone", () => {
      renderActions({
        milestone: {
          ...PENDING_MILESTONE,
          status: "RevisionRequested",
          revisionCount: 1,
          feedbackHash: "ef".repeat(32),
        },
      });
      expect(screen.getAllByText("Resubmit milestone").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(`Feedback hash: ${"ef".repeat(32)}`)).toBeTruthy();
    });

    it("validates the hash and submits exact arguments, then refreshes", async () => {
      const { submit, onConfirmed } = renderActions({
        submitHook: {
          submit: vi.fn().mockResolvedValue({
            status: "confirmed",
            hash: "confirmed-hash",
            ledger: 12,
          }),
        },
      });

      const input = screen.getByLabelText("Submission hash (64 hex characters)");
      fireEvent.change(input, { target: { value: "bad" } });
      expect(
        screen.getByText("Submission hash must be 64 hexadecimal characters."),
      ).toBeTruthy();
      const button = screen.getByRole("button", {
        name: "Submit milestone",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);

      fireEvent.change(input, { target: { value: HASH } });
      fireEvent.click(button);

      await waitFor(() =>
        expect(submit.submit).toHaveBeenCalledWith(
          "7",
          0,
          HASH,
          AGREEMENT,
          PENDING_MILESTONE,
        ),
      );
      await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    });

    it("disables submit while pending and shows pending, rejected and failed states", () => {
      renderActions({
        submitHook: {
          result: {
            status: "pending",
            hash: "pending-hash",
            message: "still pending",
          },
        },
      });
      expect(screen.getByText("Submission pending")).toBeTruthy();
      expect(
        (screen.getByRole("button", { name: "Submit milestone" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      document.body.innerHTML = "";

      renderActions({
        submitHook: {
          error: "You rejected the signing request. No transaction was submitted.",
          errorType: "user_rejected",
        },
      });
      expect(screen.getByText("Signature request rejected")).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({
        submitHook: {
          result: {
            status: "failed",
            hash: "failed-hash",
            ledger: 5,
            resultCode: "tx_failed",
            message: "The transaction failed on-chain.",
          },
        },
      });
      expect(screen.getByText("Submission failed")).toBeTruthy();
      expect(screen.getByText(/failed-hash/)).toBeTruthy();
    });
  });

  describe("revision requests", () => {
    it("shows the revision form for the client before the review deadline", () => {
      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
      });
      expect(screen.getByText("Request a revision")).toBeTruthy();
      expect(
        screen.getByLabelText("Feedback hash (64 hex characters)"),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Request revision" }),
      ).toBeTruthy();
    });

    it("hides revision controls after the review deadline, at the limit or for the wrong role", () => {
      renderActions({
        wallet: { address: CLIENT },
        milestone: { ...SUBMITTED_MILESTONE, submittedAt: "1" },
      });
      expect(screen.queryByText("Request a revision")).toBeNull();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: { ...SUBMITTED_MILESTONE, revisionCount: 3 },
      });
      expect(screen.queryByText("Request a revision")).toBeNull();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: FREELANCER },
        milestone: SUBMITTED_MILESTONE,
      });
      expect(screen.queryByText("Request a revision")).toBeNull();
    });

    it("validates feedback and requests a revision, then refreshes", async () => {
      const { revision, onConfirmed } = renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        revisionHook: {
          requestRevision: vi.fn().mockResolvedValue({
            status: "confirmed",
            hash: "revision-hash",
            ledger: 14,
          }),
        },
      });

      const input = screen.getByLabelText("Feedback hash (64 hex characters)");
      fireEvent.change(input, { target: { value: "bad" } });
      expect(
        screen.getByText("Feedback hash must be 64 hexadecimal characters."),
      ).toBeTruthy();
      expect(
        (
          screen.getByRole("button", {
            name: "Request revision",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);

      fireEvent.change(input, { target: { value: HASH } });
      fireEvent.click(screen.getByRole("button", { name: "Request revision" }));

      await waitFor(() =>
        expect(revision.requestRevision).toHaveBeenCalledWith(
          "7",
          0,
          HASH,
          AGREEMENT,
          SUBMITTED_MILESTONE,
        ),
      );
      await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    });

    it("shows revision pending, rejected signing and failed states", () => {
      // Existing revision state coverage, followed by payment states below.
      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        revisionHook: {
          result: {
            status: "pending",
            hash: "pending-hash",
            message: "still pending",
          },
        },
      });
      expect(screen.getByText("Revision request pending")).toBeTruthy();
      expect(
        (
          screen.getByRole("button", {
            name: "Request revision",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        revisionHook: {
          error: "You rejected the signing request. No transaction was submitted.",
          errorType: "user_rejected",
        },
      });
      expect(screen.getByText("Signature request rejected")).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        revisionHook: {
          result: {
            status: "failed",
            hash: "failed-hash",
            ledger: 5,
            resultCode: "tx_failed",
            message: "The transaction failed on-chain.",
          },
        },
      });
      expect(screen.getByText("Revision request failed")).toBeTruthy();
      expect(screen.getByText(/failed-hash/)).toBeTruthy();
    });
  });

  describe("approval", () => {
    it("shows approval only to the client on a Submitted milestone", () => {
      renderActions({ wallet: { address: CLIENT }, milestone: SUBMITTED_MILESTONE });
      expect(screen.getByRole("button", { name: "Approve and release payment" })).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({ wallet: { address: FREELANCER }, milestone: SUBMITTED_MILESTONE });
      expect(screen.queryByRole("button", { name: "Approve and release payment" })).toBeNull();
      document.body.innerHTML = "";

      renderActions({ wallet: { address: CLIENT }, milestone: PENDING_MILESTONE });
      expect(screen.queryByRole("button", { name: "Approve and release payment" })).toBeNull();
    });

    it("approves with exact arguments and refreshes after confirmation", async () => {
      const { approval, onConfirmed } = renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        approvalHook: {
          approve: vi.fn().mockResolvedValue({ status: "confirmed", hash: "approve-hash", ledger: 15 }),
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Approve and release payment" }));
      await waitFor(() =>
        expect(approval.approve).toHaveBeenCalledWith("7", 0, AGREEMENT, SUBMITTED_MILESTONE),
      );
      await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    });

    it("shows approval pending, error and failed states", () => {
      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        approvalHook: {
          result: { status: "pending", hash: "pending-hash", message: "still pending" },
        },
      });
      expect(screen.getByText("Approval pending")).toBeTruthy();
      expect((screen.getByRole("button", { name: "Approve and release payment" }) as HTMLButtonElement).disabled).toBe(true);
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        approvalHook: { error: "You rejected the signing request.", errorType: "user_rejected" },
      });
      expect(screen.getByText("Signature request rejected")).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        approvalHook: {
          result: {
            status: "failed",
            hash: "failed-hash",
            ledger: 5,
            resultCode: "tx_failed",
            message: "The transaction failed on-chain.",
          },
        },
      });
      expect(screen.getByText("Approval failed")).toBeTruthy();
      expect(screen.getByText(/failed-hash/)).toBeTruthy();
    });
  });

  describe("automatic release", () => {
    const AUTO_MILESTONE: Milestone = {
      ...SUBMITTED_MILESTONE,
      submittedAt: String(NOW - 259300),
    };

    it("shows claim auto-release after the review deadline for any wallet", () => {
      renderActions({ wallet: { address: RESOLVER }, milestone: AUTO_MILESTONE });
      expect(screen.getByRole("button", { name: "Claim auto-release" })).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({ wallet: { address: RESOLVER }, milestone: SUBMITTED_MILESTONE });
      expect(screen.queryByRole("button", { name: "Claim auto-release" })).toBeNull();
    });

    it("claims with exact arguments and refreshes after confirmation", async () => {
      const { autoRelease, onConfirmed } = renderActions({
        wallet: { address: RESOLVER },
        milestone: AUTO_MILESTONE,
        autoReleaseHook: {
          claim: vi.fn().mockResolvedValue({ status: "confirmed", hash: "auto-hash", ledger: 16 }),
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Claim auto-release" }));
      await waitFor(() =>
        expect(autoRelease.claim).toHaveBeenCalledWith("7", 0, AGREEMENT, AUTO_MILESTONE),
      );
      await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    });

    it("shows auto-release pending and failed states", () => {
      renderActions({
        wallet: { address: RESOLVER },
        milestone: AUTO_MILESTONE,
        autoReleaseHook: {
          result: { status: "pending", hash: "pending-hash", message: "still pending" },
        },
      });
      expect(screen.getByText("Auto-release pending")).toBeTruthy();
      expect((screen.getByRole("button", { name: "Claim auto-release" }) as HTMLButtonElement).disabled).toBe(true);
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: RESOLVER },
        milestone: AUTO_MILESTONE,
        autoReleaseHook: {
          result: {
            status: "failed",
            hash: "failed-hash",
            ledger: 5,
            resultCode: "tx_failed",
            message: "The transaction failed on-chain.",
          },
        },
      });
      expect(screen.getByText("Auto-release failed")).toBeTruthy();
    });
  });

  describe("expired refunds", () => {
    const EXPIRED_MILESTONE: Milestone = {
      ...PENDING_MILESTONE,
      deadline: String(NOW - 1),
    };

    it("shows refund only after the deadline for Pending and RevisionRequested milestones", () => {
      renderActions({ wallet: { address: RESOLVER }, milestone: EXPIRED_MILESTONE });
      expect(screen.getByRole("button", { name: "Refund expired milestone" })).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: RESOLVER },
        milestone: { ...EXPIRED_MILESTONE, status: "RevisionRequested", revisionCount: 1 },
      });
      expect(screen.getByRole("button", { name: "Refund expired milestone" })).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({ wallet: { address: RESOLVER }, milestone: PENDING_MILESTONE });
      expect(screen.queryByRole("button", { name: "Refund expired milestone" })).toBeNull();
      document.body.innerHTML = "";

      renderActions({ wallet: { address: RESOLVER }, milestone: { ...EXPIRED_MILESTONE, status: "Submitted" } });
      expect(screen.queryByRole("button", { name: "Refund expired milestone" })).toBeNull();
    });

    it("refunds with exact arguments and refreshes after confirmation", async () => {
      const { refund, onConfirmed } = renderActions({
        wallet: { address: RESOLVER },
        milestone: EXPIRED_MILESTONE,
        refundHook: {
          refund: vi.fn().mockResolvedValue({ status: "confirmed", hash: "refund-hash", ledger: 17 }),
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Refund expired milestone" }));
      await waitFor(() =>
        expect(refund.refund).toHaveBeenCalledWith("7", 0, AGREEMENT, EXPIRED_MILESTONE),
      );
      await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    });

    it("shows refund errors and failed states", () => {
      renderActions({
        wallet: { address: RESOLVER },
        milestone: EXPIRED_MILESTONE,
        refundHook: { error: "The transaction could not be simulated.", errorType: "simulation" },
      });
      expect(screen.getByText("Simulation error")).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: RESOLVER },
        milestone: EXPIRED_MILESTONE,
        refundHook: {
          result: {
            status: "failed",
            hash: "failed-hash",
            ledger: 5,
            resultCode: "tx_failed",
            message: "The transaction failed on-chain.",
          },
        },
      });
      expect(screen.getByText("Refund failed")).toBeTruthy();
    });
  });

  describe("opening a dispute", () => {
    it("shows the dispute form for either party before the review deadline", () => {
      renderActions({ wallet: { address: CLIENT }, milestone: SUBMITTED_MILESTONE });
      expect(screen.getByRole("button", { name: "Open dispute" })).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({ wallet: { address: FREELANCER }, milestone: SUBMITTED_MILESTONE });
      expect(screen.getByRole("button", { name: "Open dispute" })).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({ wallet: { address: RESOLVER }, milestone: SUBMITTED_MILESTONE });
      expect(screen.queryByRole("button", { name: "Open dispute" })).toBeNull();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: { ...SUBMITTED_MILESTONE, submittedAt: "1" },
      });
      expect(screen.queryByRole("button", { name: "Open dispute" })).toBeNull();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: { ...SUBMITTED_MILESTONE, status: "Disputed" },
      });
      expect(screen.queryByRole("button", { name: "Open dispute" })).toBeNull();
    });

    it("validates the reason hash and opens the dispute with exact arguments", async () => {
      const { openDispute, onConfirmed } = renderActions({
        wallet: { address: FREELANCER },
        milestone: SUBMITTED_MILESTONE,
        openDisputeHook: {
          open: vi.fn().mockResolvedValue({ status: "confirmed", hash: "dispute-hash", ledger: 30 }),
        },
      });
      const input = screen.getByLabelText("Reason hash (64 hex characters)");
      fireEvent.change(input, { target: { value: "bad" } });
      expect(screen.getByText("Reason hash must be 64 hexadecimal characters.")).toBeTruthy();
      expect((screen.getByRole("button", { name: "Open dispute" }) as HTMLButtonElement).disabled).toBe(true);

      fireEvent.change(input, { target: { value: HASH } });
      fireEvent.click(screen.getByRole("button", { name: "Open dispute" }));
      await waitFor(() =>
        expect(openDispute.open).toHaveBeenCalledWith("7", 0, HASH, AGREEMENT, SUBMITTED_MILESTONE),
      );
      await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
    });

    it("shows dispute pending, rejected signing and failed states", () => {
      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        openDisputeHook: {
          result: { status: "pending", hash: "pending-hash", message: "still pending" },
        },
      });
      expect(screen.getByText("Dispute pending")).toBeTruthy();
      expect((screen.getByRole("button", { name: "Open dispute" }) as HTMLButtonElement).disabled).toBe(true);
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        openDisputeHook: { error: "You rejected the signing request.", errorType: "user_rejected" },
      });
      expect(screen.getByText("Signature request rejected")).toBeTruthy();
      document.body.innerHTML = "";

      renderActions({
        wallet: { address: CLIENT },
        milestone: SUBMITTED_MILESTONE,
        openDisputeHook: {
          result: {
            status: "failed",
            hash: "failed-hash",
            ledger: 5,
            resultCode: "tx_failed",
            message: "The transaction failed on-chain.",
          },
        },
      });
      expect(screen.getByText("Dispute failed")).toBeTruthy();
      expect(screen.getByText(/failed-hash/)).toBeTruthy();
    });
  });
});
