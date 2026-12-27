import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAgreementWorkspace } from "@/hooks/use-agreement-workspace";
import { useCreateAgreement } from "@/hooks/use-create-agreement";
import { useWallet } from "@/hooks/use-wallet";

import { CreateAgreement, xlmToStroops } from "./create-agreement";

vi.mock("@/hooks/use-wallet", () => ({
  useWallet: vi.fn(),
}));

vi.mock("@/hooks/use-create-agreement", () => ({
  useCreateAgreement: vi.fn(),
}));

vi.mock("@/hooks/use-agreement-workspace", () => ({
  useAgreementWorkspace: vi.fn(),
}));

const mockUseWallet = vi.mocked(useWallet);
const mockUseCreateAgreement = vi.mocked(useCreateAgreement);
const mockUseAgreementWorkspace = vi.mocked(useAgreementWorkspace);

const CLIENT = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const FREELANCER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const RESOLVER = "GBHEMXPCKI4WUIQXSZY7IVSGHKHZOVLX6DMOB2HCAESJA57RPJMT77SO";
const HASH = "ab".repeat(32);
const DEADLINE_INPUT = "2026-12-31T12:00";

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

function makeCreate(overrides: Record<string, unknown> = {}) {
  return {
    isSubmitting: false,
    isCheckingStatus: false,
    result: null,
    error: null,
    errorType: null,
    errorHash: null,
    agreementId: null,
    create: vi.fn().mockResolvedValue(null),
    checkPendingStatus: vi.fn().mockResolvedValue(null),
    recheckPending: vi.fn().mockResolvedValue(null),
    reset: vi.fn(),
    clearError: vi.fn(),
    abandonPending: vi.fn().mockResolvedValue(false),
    isRetainedRecovery: false,
    abandonedHash: null,
    abandonmentNotice: null,
    ...overrides,
  };
}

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

function fillValidForm() {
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
}

describe("xlmToStroops", () => {
  it("converts XLM to stroops with exact decimal arithmetic", () => {
    expect(xlmToStroops("1")).toBe("10000000");
    expect(xlmToStroops("0.0000001")).toBe("1");
    expect(xlmToStroops("100.1234567")).toBe("1001234567");
    expect(xlmToStroops("0.1")).toBe("1000000");
    expect(xlmToStroops("0.10")).toBe("1000000");
    expect(xlmToStroops("12345678901234567890.1234567")).toBe(
      "123456789012345678901234567",
    );
  });

  it("rejects invalid or over-precise values", () => {
    expect(xlmToStroops("")).toBeNull();
    expect(xlmToStroops("abc")).toBeNull();
    expect(xlmToStroops("-1")).toBeNull();
    expect(xlmToStroops("1.12345678")).toBeNull();
  });
});

describe("CreateAgreement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseWallet.mockReturnValue(makeWallet() as never);
    mockUseCreateAgreement.mockReturnValue(makeCreate() as never);
    mockUseAgreementWorkspace.mockReturnValue(makeWorkspace() as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows the connected wallet as a disabled client address", () => {
    render(<CreateAgreement />);

    const client = screen.getByLabelText("Client address") as HTMLInputElement;
    expect(client.value).toBe(CLIENT);
    expect(client.disabled).toBe(true);
  });

  it("shows validation errors before submission and does not call create", () => {
    const create = vi.fn();
    mockUseCreateAgreement.mockReturnValue(makeCreate({ create }) as never);

    const view = render(<CreateAgreement />);

    fireEvent.change(screen.getByLabelText("Freelancer address"), {
      target: { value: "not-an-address" },
    });
    fireEvent.change(screen.getByLabelText("Resolver address"), {
      target: { value: "also-bad" },
    });
    fireEvent.change(screen.getByLabelText("Total amount (XLM)"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("Amount (XLM)"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("Deliverable hash (64 hex characters)"), {
      target: { value: "xyz" },
    });

    expect(screen.getByText("Freelancer must be a valid Stellar address.")).toBeTruthy();
    expect(screen.getByText("Resolver must be a valid Stellar address.")).toBeTruthy();
    expect(
      screen.getAllByText("Amount must be greater than zero.").length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText("Deliverable hash must be 64 hexadecimal characters."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(create).not.toHaveBeenCalled();
    view.unmount();
  });

  it("rejects a hash that is not 64 hex characters", () => {
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Deliverable hash (64 hex characters)"), {
      target: { value: "xyz" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create agreement" }));

    expect(
      screen.getByText("Deliverable hash must be 64 hexadecimal characters."),
    ).toBeTruthy();
  });

  it("rejects a freelancer that equals the connected client", () => {
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Freelancer address"), {
      target: { value: CLIENT },
    });

    expect(
      screen.getByText("Freelancer must differ from the client."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("rejects a resolver that equals the connected client", () => {
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Resolver address"), {
      target: { value: CLIENT },
    });

    expect(
      screen.getByText("Resolver must differ from the client."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("rejects a resolver that equals the freelancer", () => {
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Resolver address"), {
      target: { value: FREELANCER },
    });

    expect(
      screen.getByText("Resolver must differ from the freelancer."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("shows a user rejection distinctly", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        error: "You rejected the signing request. No transaction was submitted.",
        errorType: "user_rejected",
        errorHash: "rejected-hash",
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByText("Signature request rejected")).toBeTruthy();
    expect(
      screen.getByText("You rejected the signing request. No transaction was submitted."),
    ).toBeTruthy();
    expect(screen.getByText(/rejected-hash/)).toBeTruthy();
  });

  it("shows a simulation error distinctly", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        error: "Contract simulation failed.",
        errorType: "simulation",
        errorHash: "simulation-hash",
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByText("Simulation error")).toBeTruthy();
    expect(screen.getByText(/simulation-hash/)).toBeTruthy();
  });

  it("shows a submission error distinctly", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        error: "Soroban RPC rejected the transaction before it was included in a ledger. It was not submitted again.",
        errorType: "submission",
        errorHash: "submission-hash",
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByText("Submission error")).toBeTruthy();
    expect(
      screen.getByText(
        "The transaction outcome is unknown. Check the transaction hash before trying again.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/submission-hash/)).toBeTruthy();
  });

  it("shows a rejected submission without a pending claim", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        error: "Soroban RPC rejected the transaction before it was included in a ledger. It was not submitted again.",
        errorType: "not_submitted",
        errorHash: "rejected-hash",
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByText("Transaction not submitted")).toBeTruthy();
    expect(
      screen.getByText(
        "The transaction was rejected or not accepted. It was not submitted. No pending transaction exists. You can try again.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Agreement creation pending")).toBeNull();
  });

  it("shows an RPC error distinctly", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        error: "Could not read the transaction status from Soroban RPC. The transaction outcome is unknown. Check the hash before trying again.",
        errorType: "rpc",
        errorHash: "rpc-hash",
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByText("RPC error")).toBeTruthy();
    expect(
      screen.getByText(
        "The transaction outcome is unknown. Check the transaction hash before trying again.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/rpc-hash/)).toBeTruthy();
  });

  it("rejects milestone amounts that do not sum to the total", () => {
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Amount (XLM)"), {
      target: { value: "50" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create agreement" }));

    expect(
      screen.getByText("Milestone amounts must sum to the total amount."),
    ).toBeTruthy();
  });

  it("adds and removes milestone rows within the 1 to 20 limit", () => {
    render(<CreateAgreement />);

    const removeButtons = () =>
      screen.getAllByRole("button", { name: "Remove" }) as HTMLButtonElement[];
    const addButton = () =>
      screen.getByRole("button", { name: "Add milestone" }) as HTMLButtonElement;

    expect(screen.getAllByText(/^Milestone \d+$/)).toHaveLength(1);
    expect(removeButtons()[0].disabled).toBe(true);

    fireEvent.click(addButton());
    expect(screen.getAllByText(/^Milestone \d+$/)).toHaveLength(2);
    expect(removeButtons()[0].disabled).toBe(false);

    fireEvent.click(removeButtons()[1]);
    expect(screen.getAllByText(/^Milestone \d+$/)).toHaveLength(1);

    for (let index = 0; index < 25; index += 1) {
      fireEvent.click(addButton());
    }
    expect(screen.getAllByText(/^Milestone \d+$/)).toHaveLength(20);
    expect(addButton().disabled).toBe(true);
  });

  it("disables submission when the wallet is disconnected", () => {
    mockUseWallet.mockReturnValue(
      makeWallet({ isConnected: false, address: null, isTestnet: false }) as never,
    );

    render(<CreateAgreement />);
    fillValidForm();

    const submit = screen.getByRole("button", {
      name: "Create agreement",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(
      screen.getByText("Connect a Freighter wallet before creating an agreement."),
    ).toBeTruthy();
  });

  it("disables submission when the wallet is not on Testnet", () => {
    mockUseWallet.mockReturnValue(makeWallet({ isTestnet: false }) as never);

    render(<CreateAgreement />);
    fillValidForm();

    const submit = screen.getByRole("button", {
      name: "Create agreement",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(
      screen.getByText(
        "Switch Freighter to Stellar Testnet before creating an agreement.",
      ),
    ).toBeTruthy();
  });

  it("disables submission while a submission is in progress", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({ isSubmitting: true }) as never,
    );

    render(<CreateAgreement />);
    fillValidForm();

    const submit = screen.getByRole("button", {
      name: "Creating agreement…",
    }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it("submits exact stroops and Unix seconds, then imports the confirmed ID", async () => {
    const create = vi.fn().mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 10,
      returnValue: BigInt("7"),
      agreementId: "7",
    });
    const importId = vi.fn().mockResolvedValue({
      status: "imported",
      id: "7",
      record: { id: "7", source: "manual", discoveredAt: "2026-12-26T10:00:00.000Z" },
      records: [],
      merged: false,
    });
    mockUseCreateAgreement.mockReturnValue(makeCreate({ create }) as never);
    mockUseAgreementWorkspace.mockReturnValue(makeWorkspace({ importId }) as never);

    const view = render(<CreateAgreement />);
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Create agreement" }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const input = create.mock.calls[0][0];
    expect(input).toEqual({
      client: CLIENT,
      freelancer: FREELANCER,
      resolver: RESOLVER,
      totalAmount: "1001234567",
      milestones: [
        {
          amount: "1001234567",
          deliverableHash: HASH,
          deadline: String(
            Math.floor(new Date(DEADLINE_INPUT).getTime() / 1000),
          ),
        },
      ],
    });

    await waitFor(() => expect(importId).toHaveBeenCalledWith("7"));
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        create,
        isSubmitting: false,
        result: {
          status: "confirmed",
          hash: "confirmed-hash",
          ledger: 10,
          returnValue: BigInt("7"),
          agreementId: "7",
        },
      }) as never,
    );
    view.rerender(<CreateAgreement />);
    expect(screen.getByText("Agreement created")).toBeTruthy();
    expect(screen.getByText(/confirmed-hash/)).toBeTruthy();
    expect(screen.getByText(/was imported into/)).toBeTruthy();
  });

  it("shows a pending result with its hash and never resubmits", async () => {
    const create = vi.fn().mockResolvedValue({
      status: "pending",
      hash: "pending-hash",
      message: "still pending",
    });
    const importId = vi.fn();
    mockUseCreateAgreement.mockReturnValue(makeCreate({ create }) as never);
    mockUseAgreementWorkspace.mockReturnValue(makeWorkspace({ importId }) as never);

    const view = render(<CreateAgreement />);
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Create agreement" }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        create,
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
      }) as never,
    );
    view.rerender(<CreateAgreement />);
    expect(screen.getByText("Agreement creation pending")).toBeTruthy();
    expect(screen.getByText(/pending-hash/)).toBeTruthy();
    expect(screen.getByText(/not failed/i)).toBeTruthy();
    expect(importId).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("shows a failed result with its hash", async () => {
    const create = vi.fn().mockResolvedValue({
      status: "failed",
      hash: "failed-hash",
      ledger: 5,
      resultCode: "tx_failed",
      message: "failed on-chain",
    });
    mockUseCreateAgreement.mockReturnValue(makeCreate({ create }) as never);

    const view = render(<CreateAgreement />);
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Create agreement" }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        create,
        result: {
          status: "failed",
          hash: "failed-hash",
          ledger: 5,
          resultCode: "tx_failed",
          message: "failed on-chain",
        },
      }) as never,
    );
    view.rerender(<CreateAgreement />);
    expect(screen.getByText("Agreement creation failed")).toBeTruthy();
    expect(screen.getByText(/failed-hash/)).toBeTruthy();
    expect(screen.getByText(/tx_failed/)).toBeTruthy();
  });

  it("shows a hook error distinctly", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({ error: "User rejected the request." }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByText("Could not create agreement")).toBeTruthy();
    expect(screen.getByText("User rejected the request.")).toBeTruthy();
  });

  it("preserves the hash when the import fails", async () => {
    const create = vi.fn().mockResolvedValue({
      status: "confirmed",
      hash: "confirmed-hash",
      ledger: 10,
      returnValue: BigInt("7"),
      agreementId: "7",
    });
    const importId = vi.fn().mockResolvedValue({
      status: "rpc_error",
      message: "RPC unavailable",
    });
    mockUseCreateAgreement.mockReturnValue(makeCreate({ create }) as never);
    mockUseAgreementWorkspace.mockReturnValue(makeWorkspace({ importId }) as never);

    const view = render(<CreateAgreement />);
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Create agreement" }));

    await waitFor(() => expect(importId).toHaveBeenCalledWith("7"));
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        create,
        result: {
          status: "confirmed",
          hash: "confirmed-hash",
          ledger: 10,
          returnValue: BigInt("7"),
          agreementId: "7",
        },
      }) as never,
    );
    view.rerender(<CreateAgreement />);
    expect(screen.getByText(/confirmed-hash/)).toBeTruthy();
    expect(screen.getByText(/RPC unavailable/)).toBeTruthy();
    expect(screen.getByText(/Do not submit again/)).toBeTruthy();
    expect(create).toHaveBeenCalledTimes(1);
  });

  function localInput(seconds: number): string {
    const date = new Date(seconds * 1000);
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  it("rejects a deadline in the past", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Deadline"), {
      target: { value: localInput(Math.floor(Date.now() / 1000) - 60) },
    });
    expect(screen.getByText("Deadline must be in the future.")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    vi.useRealTimers();
  });

  it("rejects a deadline equal to the current time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Deadline"), {
      target: { value: localInput(Math.floor(Date.now() / 1000)) },
    });
    expect(screen.getByText("Deadline must be in the future.")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    vi.useRealTimers();
  });

  it("accepts a deadline within the permitted range", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Deadline"), {
      target: { value: localInput(Math.floor(Date.now() / 1000) + 60) },
    });
    expect(screen.queryByText("Deadline must be in the future.")).toBeNull();
    expect(
      screen.queryByText("Deadline must be no more than 90 days from now."),
    ).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    vi.useRealTimers();
  });

  it("accepts a deadline exactly at the 90-day boundary", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Deadline"), {
      target: { value: localInput(Math.floor(Date.now() / 1000) + 7_776_000) },
    });
    expect(screen.queryByText("Deadline must be in the future.")).toBeNull();
    expect(
      screen.queryByText("Deadline must be no more than 90 days from now."),
    ).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    vi.useRealTimers();
  });

  it("rejects a deadline beyond 90 days", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Deadline"), {
      target: { value: localInput(Math.floor(Date.now() / 1000) + 7_776_000 + 60) },
    });
    expect(
      screen.getByText("Deadline must be no more than 90 days from now."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    vi.useRealTimers();
  });

  it("validates multiple milestone deadlines independently", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
    render(<CreateAgreement />);
    fireEvent.change(screen.getByLabelText("Freelancer address"), {
      target: { value: FREELANCER },
    });
    fireEvent.change(screen.getByLabelText("Resolver address"), {
      target: { value: RESOLVER },
    });
    fireEvent.change(screen.getByLabelText("Total amount (XLM)"), {
      target: { value: "200" },
    });
    fireEvent.change(screen.getByLabelText("Amount (XLM)"), {
      target: { value: "100" },
    });
    fireEvent.change(screen.getByLabelText("Deliverable hash (64 hex characters)"), {
      target: { value: HASH },
    });
    fireEvent.change(screen.getByLabelText("Deadline"), {
      target: { value: localInput(Math.floor(Date.now() / 1000) + 60) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add milestone" }));
    const amounts = screen.getAllByLabelText("Amount (XLM)");
    const deadlines = screen.getAllByLabelText("Deadline");
    const hashes = screen.getAllByLabelText("Deliverable hash (64 hex characters)");
    fireEvent.change(amounts[1], { target: { value: "100" } });
    fireEvent.change(hashes[1], { target: { value: HASH } });
    fireEvent.change(deadlines[1], {
      target: { value: localInput(Math.floor(Date.now() / 1000) - 60) },
    });
    expect(
      screen.getAllByText("Deadline must be in the future.").length,
    ).toBe(1);
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(deadlines[1], {
      target: { value: localInput(Math.floor(Date.now() / 1000) + 120) },
    });
    expect(screen.queryByText("Deadline must be in the future.")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement).disabled,
    ).toBe(false);
    vi.useRealTimers();
  });

  it("blocks submission when a deadline is invalid", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
    const create = vi.fn();
    mockUseCreateAgreement.mockReturnValue(makeCreate({ create }) as never);
    render(<CreateAgreement />);
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Deadline"), {
      target: { value: localInput(Math.floor(Date.now() / 1000) - 60) },
    });
    const form = document.querySelector("form") as HTMLFormElement;
    fireEvent.submit(form);
    expect(create).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("explains the deadline rule near the deadline input", () => {
    render(<CreateAgreement />);
    expect(
      screen.getByText(
        "Deadline must be in the future and no more than 90 days from now.",
      ),
    ).toBeTruthy();
  });

  it("shows a Check status action for a pending transaction", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByRole("button", { name: "Check status" })).toBeTruthy();
    expect(screen.getByText(/pending-hash/)).toBeTruthy();
  });

  it("calls checkPendingStatus with the Check status action", async () => {
    const checkPendingStatus = vi.fn().mockResolvedValue(null);
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
        checkPendingStatus,
      }) as never,
    );

    render(<CreateAgreement />);
    fireEvent.click(screen.getByRole("button", { name: "Check status" }));

    await waitFor(() => expect(checkPendingStatus).toHaveBeenCalledTimes(1));
  });

  it("disables Check status while a check is in progress", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        isCheckingStatus: true,
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
      }) as never,
    );

    render(<CreateAgreement />);

    expect(
      (screen.getByRole("button", { name: "Checking status…" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("does not label a persisted pending transaction as retained-only after an RPC error", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
        error: "RPC failed",
        errorType: "rpc",
        errorHash: "pending-hash",
        isRetainedRecovery: false,
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.queryByText("Recovered in this tab")).toBeNull();
  });

  it("does not label a persisted pending transaction as retained-only after a storage error", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
        error: "Storage failed",
        errorType: "storage",
        errorHash: "pending-hash",
        isRetainedRecovery: false,
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.queryByText("Recovered in this tab")).toBeNull();
  });

  it("labels actual retained-only recovery correctly", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
        error: "Retained recovery needs attention.",
        errorType: "storage",
        errorHash: "pending-hash",
        isRetainedRecovery: true,
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByText("Recovered in this tab")).toBeTruthy();
    expect(
      screen.getByText(/This recovery exists only in the current browser tab/),
    ).toBeTruthy();
  });

  it("opens the abandonment confirmation dialog", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
      }) as never,
    );

    render(<CreateAgreement />);
    fireEvent.click(
      screen.getByRole("button", { name: "Abandon tracking" }),
    );

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(
      screen.getAllByText(/pending-hash/).length,
    ).toBeGreaterThan(1);
  });

  it("cancels abandonment without clearing pending state", () => {
    const abandonPending = vi.fn().mockResolvedValue(false);
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
        abandonPending,
      }) as never,
    );

    render(<CreateAgreement />);
    fireEvent.click(
      screen.getByRole("button", { name: "Abandon tracking" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(abandonPending).not.toHaveBeenCalled();
    expect(screen.getByText(/pending-hash/)).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("closes the abandonment dialog on Escape", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
      }) as never,
    );

    render(<CreateAgreement />);
    fireEvent.click(
      screen.getByRole("button", { name: "Abandon tracking" }),
    );
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("calls abandonment on confirmation", async () => {
    const abandonPending = vi.fn().mockResolvedValue(true);
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
        abandonPending,
      }) as never,
    );

    render(<CreateAgreement />);
    fireEvent.click(
      screen.getByRole("button", { name: "Abandon tracking" }),
    );
    const confirmButtons = screen.getAllByRole("button", {
      name: "Abandon tracking",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => expect(abandonPending).toHaveBeenCalledWith(true));
  });

  it("does not trigger duplicate abandonment on repeated clicks", async () => {
    let resolveAbandonment: (value: boolean) => void = () => {};
    const abandonPending = vi.fn().mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveAbandonment = resolve;
        }),
    );
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
        abandonPending,
      }) as never,
    );

    render(<CreateAgreement />);
    fireEvent.click(
      screen.getByRole("button", { name: "Abandon tracking" }),
    );
    const confirmButtons = screen.getAllByRole("button", {
      name: "Abandon tracking",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(abandonPending).toHaveBeenCalledTimes(1);
    resolveAbandonment(true);
    await waitFor(() => expect(abandonPending).toHaveBeenCalledTimes(1));
  });

  it("displays the abandoned state with hash and notice", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        abandonedHash: "abandoned-hash",
        abandonmentNotice: "Pending transaction abandoned-hash was abandoned.",
      }) as never,
    );

    render(<CreateAgreement />);

    expect(screen.getByText("Tracking abandoned")).toBeTruthy();
    expect(
      screen.getByText(
        /Pending transaction abandoned-hash was abandoned\./,
      ),
    ).toBeTruthy();
    expect(screen.getAllByText(/abandoned-hash/).length).toBeGreaterThan(1);
    expect(screen.getByText(/may still confirm/)).toBeTruthy();
  });

  it("disables pending controls while submission is running", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        isSubmitting: true,
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
      }) as never,
    );

    render(<CreateAgreement />);

    expect(
      (screen.getByRole("button", { name: "Check status" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Abandon tracking" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("blocks submission while a pending transaction exists", () => {
    mockUseCreateAgreement.mockReturnValue(
      makeCreate({
        result: {
          status: "pending",
          hash: "pending-hash",
          message: "still pending",
        },
      }) as never,
    );

    render(<CreateAgreement />);
    fillValidForm();

    expect(
      (screen.getByRole("button", { name: "Create agreement" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
