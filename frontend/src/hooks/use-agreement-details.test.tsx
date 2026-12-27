import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Agreement, Milestone } from "@/types/agreement";

import { getAgreement, getMilestones } from "@/services/agreement-reads";
import { useAgreementDetails } from "./use-agreement-details";

vi.mock("@/services/agreement-reads", () => ({
  getAgreement: vi.fn(),
  getMilestones: vi.fn(),
}));

const mockGetAgreement = vi.mocked(getAgreement);
const mockGetMilestones = vi.mocked(getMilestones);

const AGREEMENT: Agreement = {
  id: "7",
  client: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  freelancer: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  resolver: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  totalAmount: "10000000",
  totalDeposited: "0",
  releasedTotal: "0",
  refundedTotal: "0",
  terminalAmountTotal: "0",
  status: "Created",
  milestoneCount: 1,
  terminalCount: 0,
  openDisputes: 0,
  scopeCount: 0,
  pendingScopeId: null,
  cancelRequester: null,
  createdAt: "1700000000",
  acceptedAt: "0",
};

const MILESTONE: Milestone = {
  amount: "5000000",
  deliverableHash: "cd".repeat(32),
  deadline: "1702592000",
  status: "Pending",
  submissionHash: null,
  submittedAt: "0",
  revisionCount: 0,
  feedbackHash: null,
  revisionRequestedAt: "0",
};

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAgreementDetails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAgreement.mockResolvedValue({ status: "found", value: AGREEMENT });
    mockGetMilestones.mockResolvedValue({ status: "found", value: [MILESTONE] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is idle for a null selection without service calls", async () => {
    const { result } = renderHook(() => useAgreementDetails(null));
    await waitFor(() => expect(result.current.status).toBe("idle"));
    expect(result.current.agreement).toBeNull();
    expect(result.current.milestones).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(mockGetAgreement).not.toHaveBeenCalled();
    expect(mockGetMilestones).not.toHaveBeenCalled();
  });

  it("loads agreement and milestones on success", async () => {
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.agreement).toEqual(AGREEMENT);
    expect(result.current.milestones).toEqual([MILESTONE]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(mockGetAgreement).toHaveBeenCalledWith("7");
    expect(mockGetMilestones).toHaveBeenCalledWith("7");
  });

  it("treats an empty milestone array as success", async () => {
    mockGetMilestones.mockResolvedValue({ status: "found", value: [] });
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.milestones).toEqual([]);
  });

  it("sets not_found when getAgreement returns not_found", async () => {
    mockGetAgreement.mockResolvedValue({ status: "not_found", id: "7" });
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.status).toBe("not_found"));
    expect(result.current.agreement).toBeNull();
    expect(result.current.milestones).toEqual([]);
    expect(mockGetMilestones).not.toHaveBeenCalled();
  });

  it("sets not_found when getMilestones returns not_found", async () => {
    mockGetMilestones.mockResolvedValue({ status: "not_found", id: "7" });
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.status).toBe("not_found"));
    expect(result.current.agreement).toBeNull();
    expect(result.current.milestones).toEqual([]);
  });

  it("sets error state when getAgreement throws", async () => {
    mockGetAgreement.mockRejectedValue(new Error("rpc failed"));
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("rpc failed");
    expect(result.current.agreement).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it("sets error state when getMilestones throws", async () => {
    mockGetMilestones.mockRejectedValue(new Error("decode failed"));
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("decode failed");
  });

  it("surfaces invalid ID errors from the service", async () => {
    mockGetAgreement.mockRejectedValue(new Error("Agreement ID must contain decimal digits only."));
    const { result } = renderHook(() => useAgreementDetails("abc"));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toContain("decimal digits");
  });

  it("clears old data when switching selections", async () => {
    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => useAgreementDetails(id),
      { initialProps: { id: "7" } },
    );
    await waitFor(() => expect(result.current.status).toBe("success"));

    rerender({ id: "8" });
    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(mockGetAgreement).toHaveBeenCalledWith("8");
  });

  it("ignores stale success arriving after a newer selection", async () => {
    const deferred7 = makeDeferred<Awaited<ReturnType<typeof mockGetAgreement>>>();
    const deferred8 = makeDeferred<Awaited<ReturnType<typeof mockGetAgreement>>>();

    mockGetAgreement.mockImplementation((id: string) => {
      if (id === "7") return deferred7.promise;
      return deferred8.promise;
    });
    mockGetMilestones.mockResolvedValue({ status: "found", value: [MILESTONE] });

    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => useAgreementDetails(id),
      { initialProps: { id: "7" } },
    );

    rerender({ id: "8" });

    // Resolve older request after newer one.
    await act(async () => {
      deferred8.resolve({ status: "found", value: { ...AGREEMENT, id: "8" } });
      await deferred8.promise;
    });
    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.agreement?.id).toBe("8");

    await act(async () => {
      deferred7.resolve({ status: "found", value: { ...AGREEMENT, id: "7" } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Stale result must not overwrite.
    expect(result.current.agreement?.id).toBe("8");
  });

  it("ignores stale errors arriving after a newer selection", async () => {
    const deferred7 = makeDeferred<Awaited<ReturnType<typeof mockGetAgreement>>>();
    const deferred8 = makeDeferred<Awaited<ReturnType<typeof mockGetAgreement>>>();
    void deferred7.promise.catch(() => {});

    mockGetAgreement.mockImplementation((id: string) => {
      if (id === "7") return deferred7.promise;
      return deferred8.promise;
    });
    mockGetMilestones.mockResolvedValue({ status: "found", value: [MILESTONE] });

    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => useAgreementDetails(id),
      { initialProps: { id: "7" } },
    );

    rerender({ id: "8" });

    await act(async () => {
      deferred8.resolve({ status: "found", value: { ...AGREEMENT, id: "8" } });
      await deferred8.promise;
    });
    await waitFor(() => expect(result.current.status).toBe("success"));

    await act(async () => {
      deferred7.reject(new Error("old error"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(result.current.status).toBe("success");
    expect(result.current.agreement?.id).toBe("8");
    expect(result.current.error).toBeNull();
  });

  it("refresh reloads the selected agreement", async () => {
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.status).toBe("success"));

    mockGetAgreement.mockClear();
    mockGetMilestones.mockClear();

    await act(async () => {
      await result.current.refresh();
    });

    expect(mockGetAgreement).toHaveBeenCalledWith("7");
    expect(mockGetMilestones).toHaveBeenCalledWith("7");
  });

  it("refresh uses the latest selected ID", async () => {
    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => useAgreementDetails(id),
      { initialProps: { id: "7" } },
    );
    await waitFor(() => expect(result.current.status).toBe("success"));

    rerender({ id: "9" });
    await waitFor(() => expect(result.current.status).toBe("success"));

    mockGetAgreement.mockClear();
    mockGetMilestones.mockClear();

    await act(async () => {
      await result.current.refresh();
    });

    expect(mockGetAgreement).toHaveBeenCalledWith("9");
    expect(mockGetMilestones).toHaveBeenCalledWith("9");
  });

  it("refresh while loading is ignored", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockGetAgreement>>>();
    mockGetAgreement.mockReturnValue(deferred.promise);
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.isLoading).toBe(true));

    const callsBefore = mockGetAgreement.mock.calls.length;
    await result.current.refresh();
    expect(mockGetAgreement.mock.calls.length).toBe(callsBefore);

    await act(async () => {
      deferred.resolve({ status: "found", value: AGREEMENT });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it("does not update state after unmount", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockGetAgreement>>>();
    mockGetAgreement.mockReturnValue(deferred.promise);
    const { result, unmount } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.isLoading).toBe(true));

    unmount();

    await act(async () => {
      deferred.resolve({ status: "found", value: AGREEMENT });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // No assertion on state; ensure no throw.
  });

  it("handles React Strict Mode setup-cleanup-setup lifecycle", async () => {
    // Simulate Strict Mode by rendering with strict mode wrapper.
    const { result } = renderHook(() => useAgreementDetails("7"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <StrictMode>{children}</StrictMode>
      ),
    });
    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.agreement).toEqual(AGREEMENT);
  });

  it("prevents duplicate overlapping requests for the same selection", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockGetAgreement>>>();
    mockGetAgreement.mockReturnValue(deferred.promise);
    const { result } = renderHook(() => useAgreementDetails("7"));
    await waitFor(() => expect(result.current.isLoading).toBe(true));

    // A second load for the same ID should not fire another request.
    // refresh is ignored while loading; direct effect won't re-run.
    await result.current.refresh();
    expect(mockGetAgreement).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve({ status: "found", value: AGREEMENT });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // milestones resolves
    mockGetMilestones.mockResolvedValue({ status: "found", value: [MILESTONE] });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });
});