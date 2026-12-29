import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Accounting } from "@/types/agreement";
import { getAccounting } from "@/services/agreement-reads";
import {
  fundAgreement,
  type FundingAgreement,
} from "@/services/fund-agreement";
import { ContractTransactionError } from "@/services/transactions";
import { useFundAgreement } from "./use-fund-agreement";

vi.mock("@/services/fund-agreement", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/services/fund-agreement")>();
  return { ...actual, fundAgreement: vi.fn() };
});

vi.mock("@/services/agreement-reads", () => ({
  getAccounting: vi.fn(),
}));

const mockFundAgreement = vi.mocked(fundAgreement);
const mockGetAccounting = vi.mocked(getAccounting);

const mockWallet = {
  isInstalled: true,
  isConnected: true,
  address: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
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

vi.mock("./use-wallet", () => ({
  useWallet: () => mockWallet,
}));

const CLIENT = mockWallet.address;

const AGREEMENT: FundingAgreement = {
  status: "Accepted",
  client: CLIENT,
  totalAmount: "10000000",
  totalDeposited: "0",
};

const ACCOUNTING: Accounting = {
  totalAmount: "10000000",
  totalDeposited: "4000000",
  releasedTotal: "0",
  refundedTotal: "0",
  escrowBalance: "4000000",
  contractTokenBalance: "4000000",
  outstandingObligations: "10000000",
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

describe("useFundAgreement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWallet.isConnected = true;
    mockWallet.address = CLIENT;
    mockWallet.networkPassphrase = "Test SDF Network ; September 2015";
    mockWallet.isTestnet = true;
    mockGetAccounting.mockResolvedValue({ status: "found", value: ACCOUNTING });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends the client wallet and agreement snapshot on success", async () => {
    mockFundAgreement.mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 12,
    });

    const { result } = renderHook(() => useFundAgreement());
    let returned: Awaited<ReturnType<typeof result.current.fund>> | undefined;
    await act(async () => {
      returned = await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(mockFundAgreement).toHaveBeenCalledWith(
      "7",
      "4000000",
      {
        address: CLIENT,
        networkPassphrase: "Test SDF Network ; September 2015",
      },
      AGREEMENT,
    );
    expect(returned?.status).toBe("confirmed");
    expect(result.current.result?.status).toBe("confirmed");
    expect(result.current.isSubmitting).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("refreshes accounting after confirmed partial funding", async () => {
    mockFundAgreement.mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 12,
    });

    const { result } = renderHook(() => useFundAgreement());
    await act(async () => {
      await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(mockGetAccounting).toHaveBeenCalledWith("7");
    expect(result.current.accounting).toEqual(ACCOUNTING);
  });

  it("handles full funding confirmation", async () => {
    mockFundAgreement.mockResolvedValue({
      status: "confirmed",
      hash: "full-hash",
      ledger: 13,
    });
    mockGetAccounting.mockResolvedValue({
      status: "found",
      value: { ...ACCOUNTING, totalDeposited: "10000000", escrowBalance: "10000000" },
    });

    const { result } = renderHook(() => useFundAgreement());
    await act(async () => {
      await result.current.fund("7", "10000000", AGREEMENT);
    });

    expect(result.current.result?.status).toBe("confirmed");
    expect(result.current.accounting?.totalDeposited).toBe("10000000");
    expect(result.current.accounting?.escrowBalance).toBe("10000000");
  });

  it("keeps a confirmed result when the accounting read fails", async () => {
    mockFundAgreement.mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 12,
    });
    mockGetAccounting.mockRejectedValue(new Error("rpc failed"));

    const { result } = renderHook(() => useFundAgreement());
    await act(async () => {
      await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(result.current.result?.status).toBe("confirmed");
    expect(result.current.accounting).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("does not call the service when the wallet is disconnected", async () => {
    mockWallet.isConnected = false;
    mockWallet.address = "";

    const { result } = renderHook(() => useFundAgreement());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(returned).toBeNull();
    expect(mockFundAgreement).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Connect a Freighter wallet before funding an agreement.",
    );
  });

  it("does not call the service when the wallet is not on Testnet", async () => {
    mockWallet.isTestnet = false;

    const { result } = renderHook(() => useFundAgreement());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(returned).toBeNull();
    expect(mockFundAgreement).not.toHaveBeenCalled();
    expect(result.current.error).toBe(
      "Switch Freighter to Stellar Testnet before funding an agreement.",
    );
  });

  it("prevents duplicate submissions while a transaction is in flight", async () => {
    const deferred = makeDeferred<Awaited<ReturnType<typeof mockFundAgreement>>>();
    mockFundAgreement.mockReturnValue(deferred.promise as never);

    const { result } = renderHook(() => useFundAgreement());

    let first: Promise<unknown> | undefined;
    act(() => {
      first = result.current.fund("7", "4000000", AGREEMENT);
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(true));

    let second: unknown;
    await act(async () => {
      second = await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(second).toBeNull();
    expect(mockFundAgreement).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve({
        status: "confirmed",
        hash: "late-hash",
        ledger: 1,
      });
      await first;
    });
    await waitFor(() => expect(result.current.isSubmitting).toBe(false));
  });

  it("blocks another submission while a transaction is pending", async () => {
    mockFundAgreement.mockResolvedValue({
      status: "pending",
      hash: "pending-hash",
      message: "still pending",
    });

    const { result } = renderHook(() => useFundAgreement());
    await act(async () => {
      await result.current.fund("7", "4000000", AGREEMENT);
    });
    expect(result.current.result?.status).toBe("pending");

    let second: unknown;
    await act(async () => {
      second = await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(second).toBeNull();
    expect(mockFundAgreement).toHaveBeenCalledTimes(1);
    expect(result.current.error).toContain("still pending");
    expect(result.current.errorHash).toBe("pending-hash");
  });

  it("keeps a failed on-chain result with its hash", async () => {
    mockFundAgreement.mockResolvedValue({
      status: "failed",
      hash: "failed-hash",
      ledger: 5,
      resultCode: "tx_failed",
      message: "The transaction failed on-chain.",
    });

    const { result } = renderHook(() => useFundAgreement());
    await act(async () => {
      await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(result.current.result?.status).toBe("failed");
    if (result.current.result?.status === "failed") {
      expect(result.current.result.hash).toBe("failed-hash");
    }
    expect(result.current.error).toBeNull();
    expect(mockGetAccounting).not.toHaveBeenCalled();
  });

  it("exposes a rejected signing request and allows a later attempt", async () => {
    mockFundAgreement.mockRejectedValue(
      new ContractTransactionError(
        "user_rejected",
        "You rejected the signing request. No transaction was submitted.",
      ),
    );

    const { result } = renderHook(() => useFundAgreement());
    let returned: unknown;
    await act(async () => {
      returned = await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(returned).toBeNull();
    expect(result.current.result).toBeNull();
    expect(result.current.errorType).toBe("user_rejected");
    expect(mockGetAccounting).not.toHaveBeenCalled();

    mockFundAgreement.mockResolvedValue({
      status: "confirmed",
      hash: "next-hash",
      ledger: 2,
    });
    await act(async () => {
      await result.current.fund("7", "4000000", AGREEMENT);
    });
    expect(mockFundAgreement).toHaveBeenCalledTimes(2);
    expect(result.current.result?.status).toBe("confirmed");
  });

  it("exposes simulation and RPC errors with hash and type", async () => {
    mockFundAgreement.mockRejectedValue(
      new ContractTransactionError("simulation", "simulation failed", {
        hash: "simulation-hash",
        contractErrorCode: 18,
      }),
    );

    const { result } = renderHook(() => useFundAgreement());
    await act(async () => {
      await result.current.fund("7", "4000000", AGREEMENT);
    });

    expect(result.current.errorType).toBe("simulation");
    expect(result.current.errorHash).toBe("simulation-hash");
    expect(result.current.error).toBe("simulation failed");
    expect(result.current.result).toBeNull();
  });
});
