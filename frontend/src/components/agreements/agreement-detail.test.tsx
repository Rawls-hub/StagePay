import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Agreement, Milestone } from "@/types/agreement";

import { useAgreementDetails } from "@/hooks/use-agreement-details";
import { AgreementDetail } from "./agreement-detail";

vi.mock("@/hooks/use-agreement-details", () => ({
  useAgreementDetails: vi.fn(),
}));

const mockUseAgreementDetails = vi.mocked(useAgreementDetails);

const AGREEMENT: Agreement = {
  id: "7",
  client: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  freelancer: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  resolver: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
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

describe("AgreementDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    expect(screen.getByText("1 XLM")).toBeTruthy();
    expect(screen.getAllByText("Submitted")).toHaveLength(2);
    expect(screen.getByText("Milestone 1")).toBeTruthy();
  });
});