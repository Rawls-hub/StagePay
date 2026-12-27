"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { StrKey } from "@stellar/stellar-sdk";

import { useCreateAgreement } from "@/hooks/use-create-agreement";
import { useAgreementWorkspace } from "@/hooks/use-agreement-workspace";
import type { AgreementWorkspace as AgreementWorkspaceType } from "@/hooks/use-agreement-workspace";
import { useWallet } from "@/hooks/use-wallet";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

import { formatXlm, shortenAddress } from "@/lib/format";
import type { CreateAgreementInput } from "@/services/create-agreement";

const I128_MAX = BigInt("170141183460469231731687303715884105727");
const MAX_MILESTONES = 20;
// Matches the contract MAX_DEADLINE_HORIZON (90 days in seconds).
const MAX_DEADLINE_HORIZON_SECONDS = 7_776_000;

type MilestoneRow = {
  id: string;
  amount: string;
  deliverableHash: string;
  deadline: string;
};

type MilestoneErrors = {
  amount?: string;
  deliverableHash?: string;
  deadline?: string;
};

type TouchedMilestone = {
  amount?: boolean;
  deliverableHash?: boolean;
  deadline?: boolean;
};

type TouchedState = {
  freelancer: boolean;
  resolver: boolean;
  totalAmount: boolean;
  milestones: TouchedMilestone[];
};

let nextRowId = 1;

function createRow(): MilestoneRow {
  return {
    id: `milestone-${nextRowId++}`,
    amount: "",
    deliverableHash: "",
    deadline: "",
  };
}

export function xlmToStroops(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }

  const [wholePart, fractionPart = ""] = trimmed.split(".");
  if (fractionPart.length > 7) {
    return null;
  }

  const paddedFraction = fractionPart.padEnd(7, "0");
  const combined = `${wholePart}${paddedFraction}`.replace(/^0+(?=\d)/, "");

  try {
    return BigInt(combined === "" ? "0" : combined).toString();
  } catch {
    return null;
  }
}

function isValidAddress(value: string): boolean {
  return StrKey.isValidEd25519PublicKey(value.trim());
}

function amountError(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return "Amount is required.";
  }

  const stroops = xlmToStroops(trimmed);
  if (stroops === null) {
    if (trimmed.includes(".") && trimmed.split(".")[1].length > 7) {
      return "Use at most 7 decimal places.";
    }
    return "Enter a valid XLM amount.";
  }

  const amount = BigInt(stroops);
  if (amount <= BigInt(0)) {
    return "Amount must be greater than zero.";
  }
  if (amount > I128_MAX) {
    return "Amount is too large.";
  }
  return null;
}

function addressError(value: string, label: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return `${label} is required.`;
  }
  if (!isValidAddress(trimmed)) {
    return `${label} must be a valid Stellar address.`;
  }
  return null;
}

function hashError(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return "Deliverable hash is required.";
  }
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return "Deliverable hash must be 64 hexadecimal characters.";
  }
  return null;
}

function deadlineError(
  value: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string | null {
  if (value.trim().length === 0) {
    return "Deadline is required.";
  }

  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) {
    return "Enter a valid date and time.";
  }

  const seconds = Math.floor(timestamp / 1000);
  if (seconds <= 0) {
    return "Deadline must be after the Unix epoch.";
  }
  if (seconds <= nowSeconds) {
    return "Deadline must be in the future.";
  }
  if (seconds > nowSeconds + MAX_DEADLINE_HORIZON_SECONDS) {
    return "Deadline must be no more than 90 days from now.";
  }
  return null;
}

function deadlineToSeconds(value: string): string {
  return String(Math.floor(new Date(value).getTime() / 1000));
}

const errorTitleByType: Record<string, string> = {
  user_rejected: "Signature request rejected",
  wallet: "Wallet error",
  simulation: "Simulation error",
  submission: "Submission error",
  not_submitted: "Transaction not submitted",
  storage: "Storage error",
  rpc: "RPC error",
  config: "Configuration error",
};

export function CreateAgreement({
  workspace: workspaceProp,
}: {
  workspace?: AgreementWorkspaceType;
}) {
  const wallet = useWallet();
  const createAgreement = useCreateAgreement();
  const hookWorkspace = useAgreementWorkspace();
  const workspace = workspaceProp ?? hookWorkspace;


  const [freelancer, setFreelancer] = useState("");
  const [resolver, setResolver] = useState("");
  const [totalAmount, setTotalAmount] = useState("");
  const [milestones, setMilestones] = useState<MilestoneRow[]>(() => [
    createRow(),
  ]);
  const [touched, setTouched] = useState<TouchedState>({
    freelancer: false,
    resolver: false,
    totalAmount: false,
    milestones: [{}],
  });
  const [submitted, setSubmitted] = useState(false);
  const [nowSeconds, setNowSeconds] = useState<number>(0);
  const [importResult, setImportResult] = useState<unknown>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [isAbandonConfirmOpen, setIsAbandonConfirmOpen] =
    useState<boolean>(false);
  const [isAbandoning, setIsAbandoning] = useState<boolean>(false);
  const abandonConfirmRef = useRef<HTMLDivElement>(null);

  const clientAddress = wallet.address ?? "";

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowSeconds(Math.floor(Date.now() / 1000));
  }, []);

  useEffect(() => {
    if (isAbandonConfirmOpen) {
      abandonConfirmRef.current?.focus();
    }
  }, [isAbandonConfirmOpen]);

  useEffect(() => {
    if (!isAbandonConfirmOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isAbandoning) {
        event.preventDefault();
        setIsAbandonConfirmOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isAbandonConfirmOpen, isAbandoning]);

  const milestoneErrors = useMemo<MilestoneErrors[]>(() => {
    return milestones.map((milestone) => ({
      amount: amountError(milestone.amount) ?? undefined,
      deliverableHash: hashError(milestone.deliverableHash) ?? undefined,
      deadline: deadlineError(milestone.deadline, nowSeconds) ?? undefined,
    }));
  }, [milestones, nowSeconds]);

  const topLevelErrors = useMemo(() => {
    const freelancerValue = addressError(freelancer, "Freelancer");
    const resolverValue = addressError(resolver, "Resolver");
    const totalValue = amountError(totalAmount);

    let freelancerEqualityError: string | null = null;
    let resolverEqualityError: string | null = null;
    if (clientAddress.length > 0 && freelancer.trim() === clientAddress) {
      freelancerEqualityError = "Freelancer must differ from the client.";
    }
    if (clientAddress.length > 0 && resolver.trim() === clientAddress) {
      resolverEqualityError = "Resolver must differ from the client.";
    }
    if (
      freelancer.trim().length > 0 &&
      resolver.trim().length > 0 &&
      freelancer.trim() === resolver.trim()
    ) {
      resolverEqualityError = "Resolver must differ from the freelancer.";
    }

    let sumError: string | null = null;
    const totalStroops = xlmToStroops(totalAmount);
    const milestoneStroops = milestones.map((milestone) =>
      xlmToStroops(milestone.amount),
    );

    if (
      totalStroops !== null &&
      milestoneStroops.every((value) => value !== null) &&
      milestones.length > 0
    ) {
      const sum = milestoneStroops.reduce(
        (accumulator, value) => accumulator + BigInt(value as string),
        BigInt(0),
      );
      if (sum !== BigInt(totalStroops)) {
        sumError = "Milestone amounts must sum to the total amount.";
      }
    }

    return {
      freelancer: freelancerValue ?? freelancerEqualityError,
      resolver: resolverValue ?? resolverEqualityError,
      totalAmount: totalValue,
      sum: sumError,
    };
  }, [clientAddress, freelancer, resolver, totalAmount, milestones]);

  const hasValidationErrors =
    topLevelErrors.freelancer !== null ||
    topLevelErrors.resolver !== null ||
    topLevelErrors.totalAmount !== null ||
    topLevelErrors.sum !== null ||
    milestoneErrors.some(
      (errors) =>
        errors.amount !== undefined ||
        errors.deliverableHash !== undefined ||
        errors.deadline !== undefined,
    );

  const walletError =
    wallet.error ??
    (!wallet.isConnected
      ? "Connect a Freighter wallet before creating an agreement."
      : !wallet.isTestnet
        ? "Switch Freighter to Stellar Testnet before creating an agreement."
        : null);

  const isBusy =
    createAgreement.isSubmitting || workspace.isBusy || isAbandoning;

  const touchedMilestone = useCallback(
    (index: number, field: keyof MilestoneErrors) => {
      setTouched((previous) => {
        const milestones = [...previous.milestones];
        while (milestones.length <= index) {
          milestones.push({});
        }
        const current = milestones[index] ?? {};
        milestones[index] = { ...current, [field]: true };
        return { ...previous, milestones };
      });
    },
    [],
  );

  const syncTouchedMilestones = useCallback((count: number) => {
    setTouched((previous) => {
      const milestones = [...previous.milestones];
      while (milestones.length < count) {
        milestones.push({});
      }
      if (milestones.length > count) {
        milestones.length = count;
      }
      return { ...previous, milestones };
    });
  }, []);

  const handleFreelancerChange = useCallback(
    (value: string) => {
      setFreelancer(value);
      setTouched((previous) => ({ ...previous, freelancer: true }));
    },
    [],
  );

  const handleResolverChange = useCallback((value: string) => {
    setResolver(value);
    setTouched((previous) => ({ ...previous, resolver: true }));
  }, []);

  const handleTotalAmountChange = useCallback((value: string) => {
    setTotalAmount(value);
    setTouched((previous) => ({ ...previous, totalAmount: true }));
  }, []);

  const handleMilestoneChange = useCallback(
    (index: number, field: keyof MilestoneRow, value: string) => {
      setMilestones((previous) =>
        previous.map((milestone, milestoneIndex) =>
          milestoneIndex === index ? { ...milestone, [field]: value } : milestone,
        ),
      );
      if (field === "deadline") {
        setNowSeconds(Math.floor(Date.now() / 1000));
      }
      if (field !== "id") {
        touchedMilestone(index, field === "amount" ? "amount" : field === "deliverableHash" ? "deliverableHash" : "deadline");
      }
    },
    [touchedMilestone],
  );

  const handleAddMilestone = useCallback(() => {
    setMilestones((previous) => {
      if (previous.length >= MAX_MILESTONES) {
        return previous;
      }
      const next = [...previous, createRow()];
      syncTouchedMilestones(next.length);
      return next;
    });
  }, [syncTouchedMilestones]);

  const handleRemoveMilestone = useCallback(
    (index: number) => {
      setMilestones((previous) => {
        if (previous.length <= 1) {
          return previous;
        }
        const next = previous.filter((_, itemIndex) => itemIndex !== index);
        syncTouchedMilestones(next.length);
        return next;
      });
    },
    [syncTouchedMilestones],
  );

  const showFieldError = useCallback(
    (touchedValue: boolean, error: string | null | undefined) => {
      return (touchedValue || submitted) && error ? error : undefined;
    },
    [submitted],
  );

  const handleSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const currentNowSeconds = Math.floor(Date.now() / 1000);
      setNowSeconds(currentNowSeconds);
      setSubmitted(true);
      setTouched({
        freelancer: true,
        resolver: true,
        totalAmount: true,
        milestones: milestones.map(() => ({
          amount: true,
          deliverableHash: true,
          deadline: true,
        })),
      });

      const deadlineInvalidNow = milestones.some(
        (milestone) =>
          deadlineError(milestone.deadline, currentNowSeconds) !== null,
      );

      if (hasValidationErrors || walletError !== null || deadlineInvalidNow) {
        return;
      }

      const totalStroops = xlmToStroops(totalAmount);
      if (totalStroops === null) {
        return;
      }

      const input: CreateAgreementInput = {
        client: clientAddress,
        freelancer: freelancer.trim(),
        resolver: resolver.trim(),
        totalAmount: totalStroops,
        milestones: milestones.map((milestone) => ({
          amount: xlmToStroops(milestone.amount) as string,
          deliverableHash: milestone.deliverableHash.trim().toLowerCase(),
          deadline: deadlineToSeconds(milestone.deadline),
        })),
      };

      setImportResult(null);
      setImportError(null);

      const result = await createAgreement.create(input);

      if (result?.status === "confirmed" && result.agreementId) {
        try {
          const imported = await workspace.importId(result.agreementId);
          setImportResult(imported);
          if (imported && typeof imported === "object" && "status" in imported && imported.status !== "imported") {
            setImportError(
              "message" in imported && typeof imported.message === "string"
                ? imported.message
                : "The agreement was created, but it could not be imported.",
            );
          }
        } catch (caught) {
          setImportError(
            caught instanceof Error
              ? caught.message
              : "The agreement was created, but it could not be imported.",
          );
        }
      }
    },
    [
      clientAddress,
      createAgreement,
      freelancer,
      hasValidationErrors,
      milestones,
      resolver,
      totalAmount,
      walletError,
      workspace,
    ],
  );

  const totalStroops = xlmToStroops(totalAmount);
  const milestoneStroops = milestones.map((milestone) =>
    xlmToStroops(milestone.amount),
  );
  const hasPendingTransaction =
    createAgreement.result?.status === "pending";
  const isRetainedRecovery = createAgreement.isRetainedRecovery;
  const handleAbandonPending = useCallback(async () => {
    setIsAbandoning(true);
    try {
      await createAgreement.abandonPending(true);
    } finally {
      setIsAbandoning(false);
      setIsAbandonConfirmOpen(false);
    }
  }, [createAgreement]);

  const canSubmit =
    !isBusy &&
    !hasPendingTransaction &&
    wallet.isConnected &&
    wallet.isTestnet &&
    !hasValidationErrors &&
    clientAddress.length > 0;

  return (
    <section className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Create agreement</CardTitle>
              <CardDescription>
                Create a milestone-based escrow agreement on Stellar Testnet.
                Submitting requests a Freighter signature and writes the
                agreement on-chain.
              </CardDescription>
            </div>
            <Badge tone={wallet.isTestnet && wallet.isConnected ? "success" : "warning"}>
              {wallet.isTestnet && wallet.isConnected ? "Testnet ready" : "Wallet required"}
            </Badge>
          </div>
        </CardHeader>

        <CardContent>
          <form className="space-y-6" onSubmit={handleSubmit} noValidate>
            {walletError ? (
              <div className="rounded-control border border-amber-border bg-amber-soft p-4 text-sm text-amber">
                {walletError}
              </div>
            ) : null}

            <div className="grid gap-5 sm:grid-cols-2">
              <Input
                id="create-client"
                label="Client address"
                value={clientAddress}
                disabled
                hint="Automatically uses the connected wallet. This cannot be changed."
              />
              <Input
                id="create-freelancer"
                label="Freelancer address"
                value={freelancer}
                onChange={(event) => handleFreelancerChange(event.target.value)}
                placeholder="G..."
                disabled={isBusy}
                error={showFieldError(
                  touched.freelancer,
                  topLevelErrors.freelancer,
                )}
              />
              <Input
                id="create-resolver"
                label="Resolver address"
                value={resolver}
                onChange={(event) => handleResolverChange(event.target.value)}
                placeholder="G..."
                disabled={isBusy}
                error={showFieldError(
                  touched.resolver,
                  topLevelErrors.resolver,
                )}
              />
              <Input
                id="create-total-amount"
                label="Total amount (XLM)"
                value={totalAmount}
                onChange={(event) => handleTotalAmountChange(event.target.value)}
                placeholder="e.g. 100.00"
                inputMode="decimal"
                disabled={isBusy}
                error={showFieldError(
                  touched.totalAmount,
                  topLevelErrors.totalAmount,
                )}
                hint={
                  totalStroops !== null
                    ? `${formatXlm(totalStroops)} (${totalStroops} stroops)`
                    : "Enter the total XLM amount."
                }
              />
            </div>

            {topLevelErrors.sum ? (
              <p className="text-xs font-medium text-danger">
                {showFieldError(true, topLevelErrors.sum)}
              </p>
            ) : null}

            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Milestones</h3>
                  <p className="text-xs leading-5 text-ink-muted">
                    Add 1 to {MAX_MILESTONES} milestones. Amounts must sum to the
                    total.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleAddMilestone}
                  disabled={isBusy || milestones.length >= MAX_MILESTONES}
                >
                  Add milestone
                </Button>
              </div>

              <div className="space-y-4">
                {milestones.map((milestone, index) => (
                  <div
                    key={milestone.id}
                    className="rounded-control border border-line bg-canvas/40 p-4"
                  >
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-ink">
                        Milestone {index + 1}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleRemoveMilestone(index)}
                        disabled={isBusy || milestones.length <= 1}
                      >
                        Remove
                      </Button>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <Input
                        id={`milestone-${index}-amount`}
                        label="Amount (XLM)"
                        value={milestone.amount}
                        onChange={(event) =>
                          handleMilestoneChange(index, "amount", event.target.value)
                        }
                        placeholder="e.g. 50.00"
                        inputMode="decimal"
                        disabled={isBusy}
                        error={showFieldError(
                          touched.milestones[index]?.amount === true,
                          milestoneErrors[index]?.amount,
                        )}
                      />
                      <Input
                        id={`milestone-${index}-deadline`}
                        label="Deadline"
                        type="datetime-local"
                        value={milestone.deadline}
                        onChange={(event) =>
                          handleMilestoneChange(index, "deadline", event.target.value)
                        }
                        disabled={isBusy}
                        error={showFieldError(
                          touched.milestones[index]?.deadline === true,
                          milestoneErrors[index]?.deadline,
                        )}
                        hint="Deadline must be in the future and no more than 90 days from now."
                      />
                      <div className="sm:col-span-2">
                        <Input
                          id={`milestone-${index}-hash`}
                          label="Deliverable hash (64 hex characters)"
                          value={milestone.deliverableHash}
                          onChange={(event) =>
                            handleMilestoneChange(
                              index,
                              "deliverableHash",
                              event.target.value,
                            )
                          }
                          placeholder="abcd... (64 hex characters)"
                          disabled={isBusy}
                          error={showFieldError(
                            touched.milestones[index]?.deliverableHash === true,
                            milestoneErrors[index]?.deliverableHash,
                          )}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <Card className="bg-canvas/40">
              <CardHeader>
                <CardTitle>Confirmation summary</CardTitle>
                <CardDescription>
                  Review these details before submitting. Submission creates an
                  on-chain agreement and requests a Freighter signature.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
                      Client
                    </dt>
                    <dd className="break-words text-ink">
                      {clientAddress ? shortenAddress(clientAddress) : "Not connected"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
                      Freelancer
                    </dt>
                    <dd className="break-words text-ink">
                      {freelancer.trim() ? shortenAddress(freelancer.trim()) : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
                      Resolver
                    </dt>
                    <dd className="break-words text-ink">
                      {resolver.trim() ? shortenAddress(resolver.trim()) : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
                      Total amount
                    </dt>
                    <dd className="text-ink">
                      {totalStroops !== null
                        ? formatXlm(totalStroops)
                        : totalAmount.trim() || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
                      Milestones
                    </dt>
                    <dd className="text-ink">{milestones.length}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
                      Milestone sum
                    </dt>
                    <dd className="text-ink">
                      {milestoneStroops.every((value) => value !== null)
                        ? formatXlm(
                            milestoneStroops
                              .reduce(
                                (accumulator, value) =>
                                  accumulator + BigInt(value as string),
                                BigInt(0),
                              )
                              .toString(),
                          )
                        : "—"}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={!canSubmit}>
                {createAgreement.isSubmitting
                  ? "Creating agreement…"
                  : "Create agreement"}
              </Button>
              <p className="text-xs leading-5 text-ink-muted">
                This action creates an on-chain agreement and asks Freighter to
                sign the transaction.
              </p>
            </div>
          </form>
        </CardContent>
      </Card>

      {createAgreement.result?.status === "confirmed" ? (
        <Card>
          <CardHeader>
            <CardTitle>Agreement created</CardTitle>
            <CardDescription>
              The transaction was confirmed on Stellar Testnet.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              <span className="font-semibold text-ink">Agreement ID:</span>{" "}
              {createAgreement.result.agreementId ?? "Not available from the transaction response."}
            </p>
            <p>
              <span className="font-semibold text-ink">Transaction hash:</span>{" "}
              {createAgreement.result.hash}
            </p>
            {importResult &&
            typeof importResult === "object" &&
            "status" in importResult &&
            importResult.status === "imported" ? (
              <p className="text-emerald">
                Agreement {createAgreement.result.agreementId} was imported into
                the workspace.
              </p>
            ) : importError ? (
              <p className="text-danger">
                {importError} The transaction hash above is preserved. Do not
                submit again.
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {createAgreement.result?.status === "pending" ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Agreement creation pending</CardTitle>
                <CardDescription>
                  The transaction has not been confirmed yet. It is not failed.
                </CardDescription>
              </div>
              {isRetainedRecovery ? (
                <Badge tone="warning">Recovered in this tab</Badge>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>{createAgreement.result.message}</p>
            <p>
              <span className="font-semibold text-ink">Status:</span> pending
            </p>
            <p>
              <span className="font-semibold text-ink">Transaction hash:</span>{" "}
              {createAgreement.result.hash}
            </p>
            {isRetainedRecovery ? (
              <div className="rounded-control border border-amber-border bg-amber-soft p-3 text-xs leading-5 text-amber">
                This recovery exists only in the current browser tab. It may be
                lost if you refresh or close the tab.
              </div>
            ) : (
              <p className="text-xs text-ink-muted">
                The transaction hash is preserved. Do not submit again.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void createAgreement.checkPendingStatus()}
                disabled={
                  createAgreement.isCheckingStatus || isBusy || isAbandoning
                }
              >
                {createAgreement.isCheckingStatus
                  ? "Checking status…"
                  : "Check status"}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => setIsAbandonConfirmOpen(true)}
                disabled={
                  createAgreement.isCheckingStatus || isBusy || isAbandoning
                }
              >
                Abandon tracking
              </Button>
              <p className="text-xs leading-5 text-ink-muted">
                This checks the existing transaction hash only. It does not
                rebuild, sign, or submit a transaction.
              </p>
            </div>
            {isAbandonConfirmOpen ? (
              <div
                ref={abandonConfirmRef}
                tabIndex={-1}
                role="alertdialog"
                aria-labelledby="abandon-title"
                aria-describedby="abandon-description"
                className="space-y-3 rounded-control border border-danger-border bg-danger-soft p-4"
              >
                <div>
                  <p id="abandon-title" className="text-sm font-semibold text-danger">
                    Abandon local tracking?
                  </p>
                  <p
                    id="abandon-description"
                    className="mt-1 text-xs leading-5 text-danger"
                  >
                    This does not cancel the Stellar transaction. The
                    transaction may still confirm. Abandoning tracking only
                    stops StagePay from following this hash. Another creation
                    attempt could create a duplicate agreement and incur
                    additional fees.
                  </p>
                </div>
                <p className="break-all font-mono text-xs text-ink">
                  {createAgreement.result.hash}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsAbandonConfirmOpen(false)}
                    disabled={isAbandoning}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => void handleAbandonPending()}
                    disabled={isAbandoning}
                  >
                    {isAbandoning ? "Abandoning…" : "Abandon tracking"}
                  </Button>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {createAgreement.abandonedHash ? (
        <Card>
          <CardHeader>
            <CardTitle>Tracking abandoned</CardTitle>
            <CardDescription>
              StagePay is no longer following this transaction locally.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              {createAgreement.abandonmentNotice ??
                `Pending transaction ${createAgreement.abandonedHash} was abandoned.`}
            </p>
            <p>
              <span className="font-semibold text-ink">Transaction hash:</span>{" "}
              {createAgreement.abandonedHash}
            </p>
            <p className="text-xs leading-5 text-ink-muted">
              This does not cancel the Stellar transaction. The transaction may
              still confirm. Abandoning tracking only stops StagePay from
              following this hash. Another creation attempt could create a
              duplicate agreement and incur additional fees.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {createAgreement.result?.status === "failed" ? (
        <Card>
          <CardHeader>
            <CardTitle>Agreement creation failed</CardTitle>
            <CardDescription>
              The transaction was submitted but failed on-chain.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>{createAgreement.result.message}</p>
            <p>
              <span className="font-semibold text-ink">Transaction hash:</span>{" "}
              {createAgreement.result.hash}
            </p>
            {createAgreement.result.ledger ? (
              <p>
                <span className="font-semibold text-ink">Ledger:</span>{" "}
                {createAgreement.result.ledger}
              </p>
            ) : null}
            {createAgreement.result.resultCode ? (
              <p>
                <span className="font-semibold text-ink">Result code:</span>{" "}
                {createAgreement.result.resultCode}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {createAgreement.error ? (
        <Card>
          <CardHeader>
            <CardTitle>
              {createAgreement.errorType
                ? (errorTitleByType[createAgreement.errorType] ??
                  "Could not create agreement")
                : "Could not create agreement"}
            </CardTitle>
            <CardDescription>
              {createAgreement.errorType === "rpc" ||
              createAgreement.errorType === "submission"
                ? "The transaction outcome is unknown. Check the transaction hash before trying again."
                : createAgreement.errorType === "storage"
                  ? "The transaction was submitted, but its hash could not be saved. Its outcome must be checked using the retained transaction hash in this tab. Closing or refreshing the browser before recovery may lose the hash and release the lock."
                  : createAgreement.errorType === "not_submitted"
                    ? "The transaction was rejected or not accepted. It was not submitted. No pending transaction exists. You can try again."
                    : "No transaction was confirmed."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-danger">
            <p>{createAgreement.error}</p>
            {createAgreement.errorHash ? (
              <p>
                <span className="font-semibold text-ink">Transaction hash:</span>{" "}
                {createAgreement.errorHash}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </section>
  );
}

export default CreateAgreement;
