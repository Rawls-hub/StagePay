"use client";

import { StrKey } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import type { AgreementId } from "@/types/agreement";
import type { ConnectedWallet } from "@/services/transactions";
import {
  ContractTransactionError,
  pollTransactionStatus,
} from "@/services/transactions";
import type {
  CreateAgreementInput,
  CreateAgreementResult,
} from "@/services/create-agreement";
import { createAgreement } from "@/services/create-agreement";
import {
  RecoveredAgreementVerificationError,
  verifyRecoveredCreateAgreement,
} from "@/services/recovered-create-agreement";
import {
  clearPendingCreateAgreement,
  loadPendingCreateAgreement,
  savePendingCreateAgreement,
  type PendingCreateAgreementScope,
} from "@/services/pending-create-agreement";
import { getAgreementStorageScope } from "@/services/agreement-storage";
import {
  acquireCreateAgreementLock,
  getRetainedCreateAgreement,
  releaseRetainedCreateAgreementLock,
  retainCreateAgreementLock,
} from "@/services/create-agreement-lock";
import { getSorobanServer } from "@/services/soroban";
import { useWallet } from "./use-wallet";

export interface UseCreateAgreementState {
  isSubmitting: boolean;
  isCheckingStatus: boolean;
  isRetainedRecovery: boolean;
  result: CreateAgreementResult | null;
  error: string | null;
  errorType: string | null;
  errorHash: string | null;
  agreementId: AgreementId | null;
  abandonedHash: string | null;
  abandonmentNotice: string | null;
}

export interface UseCreateAgreementActions {
  create: (input: CreateAgreementInput) => Promise<CreateAgreementResult | null>;
  checkPendingStatus: () => Promise<CreateAgreementResult | null>;
  recheckPending: () => Promise<CreateAgreementResult | null>;
  abandonPending: (
    confirmed: boolean | { confirmed?: boolean },
  ) => Promise<boolean>;
  reset: () => void;
  clearError: () => void;
}

export type UseCreateAgreement = UseCreateAgreementState & UseCreateAgreementActions;

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "An unexpected error occurred.";
}

const STORAGE_RECOVERY_ERROR =
  "The transaction was submitted, but its hash could not be saved. Its outcome must be checked using the retained transaction hash in this tab. Closing or refreshing the browser before recovery may lose the hash and release the lock.";

const UNKNOWN_OUTCOME_RECOVERY_ERROR =
  "The transaction was submitted, but its outcome is unknown. It must be checked using the retained transaction hash in this tab. Closing or refreshing the browser before recovery may lose the hash and release the lock.";

function savedPendingResult(hash: string): CreateAgreementResult {
  return {
    status: "pending",
    hash,
    message:
      "A previous agreement creation is still pending. Check its status before creating another agreement.",
  };
}

export function useCreateAgreement(): UseCreateAgreement {
  const wallet = useWallet();
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [result, setResult] = useState<CreateAgreementResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorType, setErrorType] = useState<string | null>(null);
  const [errorHash, setErrorHash] = useState<string | null>(null);
  const [agreementId, setAgreementId] = useState<AgreementId | null>(null);
  const [abandonedHash, setAbandonedHash] = useState<string | null>(null);
  const [abandonmentNotice, setAbandonmentNotice] = useState<string | null>(null);

  const mountedRef = useRef<boolean>(true);
  const submittingRef = useRef<boolean>(false);
  const acquiringRef = useRef<boolean>(false);
  const checkingRef = useRef<boolean>(false);
  const abandoningRef = useRef<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const retained = getRetainedCreateAgreement();
    if (retained !== null) {
      const recoveryError =
        retained.errorKind === undefined
          ? STORAGE_RECOVERY_ERROR
          : UNKNOWN_OUTCOME_RECOVERY_ERROR;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResult(savedPendingResult(retained.hash));
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError(
        retained.scopeError
          ? `${recoveryError} Recovery scope could not be saved: ${retained.scopeError}`
          : recoveryError,
      );
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setErrorType(retained.errorKind ?? "storage");
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setErrorHash(retained.hash);
      return;
    }
    try {
      const loaded = loadPendingCreateAgreement();
      if (loaded.status === "ok") {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setResult(savedPendingResult(loaded.record.hash));
      }
    } catch {
      // Ignore storage read failures.
    }
  }, []);

  const create = useCallback(
    async (input: CreateAgreementInput): Promise<CreateAgreementResult | null> => {
      if (
        submittingRef.current ||
        acquiringRef.current ||
        abandoningRef.current
      ) {
        return null;
      }

      acquiringRef.current = true;
      let lock: Awaited<ReturnType<typeof acquireCreateAgreementLock>> | null = null;
      try {
        lock = await acquireCreateAgreementLock();
      } catch (caught) {
        acquiringRef.current = false;
        if (mountedRef.current) {
          setError(toErrorMessage(caught));
          setErrorType(null);
          setErrorHash(null);
        }
        return null;
      }

      let retainLock = false;
      try {
        if (result?.status === "pending") {
        if (mountedRef.current) {
          setError(
            "A pending agreement creation must be checked before creating another.",
          );
          setErrorType(null);
          setErrorHash(result.hash);
        }
        return null;
      }

        try {
          const loaded = loadPendingCreateAgreement();
          if (loaded.status === "ok") {
            const pending = savedPendingResult(loaded.record.hash);
            if (mountedRef.current) {
              setResult(pending);
              setError(
                "A pending agreement creation must be checked before creating another.",
              );
              setErrorType(null);
              setErrorHash(loaded.record.hash);
            }
            return null;
          }
        } catch {
          // Ignore storage read failures.
        }

        if (
          !wallet.isConnected ||
          !wallet.address ||
          !StrKey.isValidEd25519PublicKey(wallet.address) ||
          !wallet.networkPassphrase ||
          !wallet.isTestnet
        ) {
          if (mountedRef.current) {
            if (!wallet.isConnected || !wallet.address) {
              setError("Connect a Freighter wallet before creating an agreement.");
            } else if (!StrKey.isValidEd25519PublicKey(wallet.address)) {
              setError("Connect a valid Freighter wallet before creating an agreement.");
            } else if (!wallet.isTestnet) {
              setError("Switch Freighter to Stellar Testnet before creating an agreement.");
            } else {
              setError("Connect a Freighter wallet before creating an agreement.");
            }
          }
          return null;
        }

        const clientAddress = wallet.address as string;
        submittingRef.current = true;
        if (mountedRef.current) {
          setIsSubmitting(true);
          setError(null);
          setResult(null);
          setAbandonedHash(null);
          setAbandonmentNotice(null);
        }

        try {
          const connectedWallet: ConnectedWallet = {
            address: wallet.address,
            networkPassphrase: wallet.networkPassphrase,
          };
          const serviceResult = await createAgreement(input, connectedWallet, {
            onTransactionSubmitted: async (hash) => {
              try {
                const scope = getAgreementStorageScope();
                const saved = savePendingCreateAgreement(
                  {
                    version: 1,
                    contractId: scope.contractId,
                    networkPassphrase: scope.networkPassphrase,
                    hash,
                    client: clientAddress,
                    createdAt: new Date().toISOString(),
                  },
                  { scope },
                );
                if (!saved.ok) {
                  throw new Error(saved.message);
                }
              } catch (error) {
                if (mountedRef.current) {
                  setResult(savedPendingResult(hash));
                  setError(
                    error instanceof Error && error.message.length > 0
                      ? error.message
                      : "Could not persist the submitted transaction hash. The transaction may still confirm on-chain.",
                  );
                  setErrorType("storage");
                  setErrorHash(hash);
                }
                throw error;
              }
            },
          });

          if (mountedRef.current) {
            setResult(serviceResult);
            setError(null);
            setAbandonedHash(null);
            setAbandonmentNotice(null);
            if (serviceResult.status === "confirmed") {
              setAgreementId(serviceResult.agreementId ?? null);
            }
            if (serviceResult.status === "pending") {
              try {
                const scope = getAgreementStorageScope();
                savePendingCreateAgreement(
                  {
                    version: 1,
                    contractId: scope.contractId,
                    networkPassphrase: scope.networkPassphrase,
                    hash: serviceResult.hash,
                    client: clientAddress,
                    createdAt: new Date().toISOString(),
                  },
                  { scope },
                );
              } catch {
                // Keep the in-memory pending result even if storage fails.
              }
            } else {
              try {
                const scope = getAgreementStorageScope();
                clearPendingCreateAgreement({
                  scope,
                  expectedHash: serviceResult.hash,
                });
              } catch {
                // Ignore storage cleanup failures.
              }
            }
          }
          return serviceResult;
        } catch (caught) {
          const transactionError =
            caught instanceof ContractTransactionError ? caught : null;
          let retentionProblem: string | null = null;

          const shouldRetainUnknownOutcome =
            transactionError !== null &&
            transactionError.hash !== undefined &&
            (transactionError.kind === "storage" ||
              transactionError.kind === "rpc" ||
              transactionError.kind === "submission");

          if (shouldRetainUnknownOutcome && transactionError?.hash) {
            retainLock = true;
            const errorKind =
              transactionError.kind === "storage"
                ? undefined
                : transactionError.kind;
            try {
              const scope = getAgreementStorageScope();
              retainCreateAgreementLock(lock, {
                hash: transactionError.hash,
                contractId: scope.contractId,
                networkPassphrase: scope.networkPassphrase,
                client: clientAddress,
                ...(errorKind !== undefined ? { errorKind } : {}),
              });
            } catch (scopeCaught) {
              retentionProblem = toErrorMessage(scopeCaught);
              try {
                retainCreateAgreementLock(lock, {
                  hash: transactionError.hash,
                  contractId: null,
                  networkPassphrase: null,
                  client: clientAddress,
                  scopeError: retentionProblem,
                  ...(errorKind !== undefined ? { errorKind } : {}),
                });
              } catch (retainCaught) {
                retainLock = false;
                retentionProblem = `Could not register the retained transaction: ${toErrorMessage(retainCaught)}`;
              }
            }
          }

          if (mountedRef.current) {
            if (
              transactionError !== null &&
              transactionError.hash &&
              (transactionError.kind === "submission" ||
                transactionError.kind === "storage" ||
                transactionError.kind === "rpc")
            ) {
              setResult(savedPendingResult(transactionError.hash));
              setError(
                retentionProblem === null
                  ? toErrorMessage(transactionError)
                  : `${toErrorMessage(transactionError)} ${retentionProblem}`,
              );
              setErrorType(transactionError.kind);
              setErrorHash(transactionError.hash);
            } else {
              setError(
                retentionProblem === null
                  ? toErrorMessage(caught)
                  : `${toErrorMessage(caught)} ${retentionProblem}`,
              );
              setResult(null);
              if (transactionError !== null) {
                setErrorType(transactionError.kind);
                setErrorHash(transactionError.hash ?? null);
              } else {
                setErrorType(null);
                setErrorHash(null);
              }
            }
          }
          return null;
        } finally {
          submittingRef.current = false;
          if (mountedRef.current) {
            setIsSubmitting(false);
          }
        }
      } finally {
        acquiringRef.current = false;
        if (!retainLock) {
          lock.release();
        }
      }
    },
    [
      result,
      wallet.isConnected,
      wallet.address,
      wallet.networkPassphrase,
      wallet.isTestnet,
    ],
  );

  const checkPendingStatus = useCallback(async (): Promise<CreateAgreementResult | null> => {
    if (
      checkingRef.current ||
      submittingRef.current ||
      acquiringRef.current ||
      abandoningRef.current
    ) {
      return result;
    }
    if (!result || result.status !== "pending") {
      return result;
    }

    const expectedAddress = wallet.address;
    const expectedPassphrase = wallet.networkPassphrase;
    const walletReady =
      wallet.isConnected &&
      typeof expectedAddress === "string" &&
      StrKey.isValidEd25519PublicKey(expectedAddress) &&
      wallet.isTestnet &&
      typeof expectedPassphrase === "string" &&
      expectedPassphrase.length > 0;
    if (!walletReady) {
      return result;
    }

    let persistedClient: string | undefined;
    try {
      const loaded = loadPendingCreateAgreement();
      if (loaded.status === "ok") {
        persistedClient = loaded.record.client;
      }
    } catch {
      // Ignore storage read failures.
    }
    if (!persistedClient) {
      const retained = getRetainedCreateAgreement();
      if (retained?.client) {
        persistedClient = retained.client;
      }
    }
    if (persistedClient && expectedAddress !== persistedClient) {
      return result;
    }

    const hash = result.hash;
    checkingRef.current = true;
    setIsCheckingStatus(true);
    try {
      const server = getSorobanServer();
      const polled = await pollTransactionStatus(hash, server);

      if (!mountedRef.current) {
        return null;
      }
      if (
        wallet.address !== expectedAddress ||
        wallet.networkPassphrase !== expectedPassphrase ||
        !wallet.isConnected ||
        !wallet.isTestnet
      ) {
        return result;
      }

      if (polled.status === "pending") {
        setResult(polled);
        setError(null);
        setErrorType(null);
        setErrorHash(null);
        return polled;
      }

      // Legacy records without a persisted owner cannot be verified. Keep
      // them pending instead of claiming ownership.
      if (!persistedClient) {
        return result;
      }

      // Verify transaction origin and on-chain agreement state before
      // treating the recovered transaction as confirmed or failed.
      const verified = await verifyRecoveredCreateAgreement(
        hash,
        server,
        persistedClient,
      );

      if (!mountedRef.current) {
        return null;
      }
      if (
        wallet.address !== expectedAddress ||
        wallet.networkPassphrase !== expectedPassphrase ||
        !wallet.isConnected ||
        !wallet.isTestnet
      ) {
        return result;
      }

      if (verified.status === "pending") {
        setResult(verified);
        setError(null);
        setErrorType(null);
        setErrorHash(null);
        return verified;
      }

      if (verified.status === "confirmed") {
        const nextResult: CreateAgreementResult = {
          status: "confirmed",
          hash: verified.hash,
          ledger: verified.ledger,
          returnValue: verified.returnValue,
          agreementId: verified.agreementId,
        };
        setResult(nextResult);
        setAgreementId(verified.agreementId);
        setError(null);
        setErrorType(null);
        setErrorHash(null);
        setAbandonedHash(null);
        setAbandonmentNotice(null);
        const retainedForCompletion = getRetainedCreateAgreement();
        if (
          retainedForCompletion === null ||
          retainedForCompletion.hash === hash
        ) {
          try {
            const scope = getAgreementStorageScope();
            const cleared = clearPendingCreateAgreement({
              scope,
              expectedHash: hash,
            });
            if (cleared.ok) {
              releaseRetainedCreateAgreementLock(hash);
            }
          } catch {
            // Ignore storage cleanup failures.
          }
        }
        return nextResult;
      }

      setResult(verified);
      setError(null);
      setErrorType(null);
      setErrorHash(null);
      setAbandonedHash(null);
      setAbandonmentNotice(null);
      const retainedForFailure = getRetainedCreateAgreement();
      if (
        retainedForFailure === null ||
        retainedForFailure.hash === hash
      ) {
        try {
          const scope = getAgreementStorageScope();
          const cleared = clearPendingCreateAgreement({
            scope,
            expectedHash: hash,
          });
          if (cleared.ok) {
            releaseRetainedCreateAgreementLock(hash);
          }
        } catch {
          // Ignore storage cleanup failures.
        }
      }
      return verified;
    } catch (caught) {
      if (mountedRef.current) {
        setError(toErrorMessage(caught));
        if (caught instanceof ContractTransactionError) {
          setErrorType(caught.kind);
          setErrorHash(caught.hash ?? hash);
        } else if (caught instanceof RecoveredAgreementVerificationError) {
          setErrorType("verification");
          setErrorHash(caught.hash || hash);
        } else {
          setErrorType("rpc");
          setErrorHash(hash);
        }
      }
      return null;
    } finally {
      checkingRef.current = false;
      if (mountedRef.current) {
        setIsCheckingStatus(false);
      }
    }
  }, [
    result,
    wallet.isConnected,
    wallet.address,
    wallet.networkPassphrase,
    wallet.isTestnet,
  ]);

  const abandonPending = useCallback(
    async (
      confirmed: boolean | { confirmed?: boolean },
    ): Promise<boolean> => {
      const isConfirmed =
        typeof confirmed === "boolean"
          ? confirmed
          : confirmed?.confirmed === true;
      if (!isConfirmed) {
        return false;
      }
      if (!result || result.status !== "pending") {
        return false;
      }
      if (
        checkingRef.current ||
        submittingRef.current ||
        acquiringRef.current ||
        abandoningRef.current
      ) {
        return false;
      }

      const hash = result.hash;
      const retainedAtStart = getRetainedCreateAgreement();
      if (retainedAtStart !== null && retainedAtStart.hash !== hash) {
        return false;
      }

      let persistedClient: string | undefined;
      try {
        const loaded = loadPendingCreateAgreement();
        if (loaded.status === "ok") {
          persistedClient = loaded.record.client;
        }
      } catch {
        // Ignore storage read failures.
      }
      if (!persistedClient) {
        const retained = getRetainedCreateAgreement();
        if (retained?.client) {
          persistedClient = retained.client;
        }
      }

      const disconnected = !wallet.isConnected;
      const expectedAddress = wallet.address;
      const expectedPassphrase = wallet.networkPassphrase;
      const walletReady =
        !disconnected &&
        wallet.isConnected &&
        typeof expectedAddress === "string" &&
        StrKey.isValidEd25519PublicKey(expectedAddress) &&
        wallet.isTestnet &&
        typeof expectedPassphrase === "string" &&
        expectedPassphrase.length > 0;

      // A connected wallet must be a valid Testnet wallet. Disconnected
      // wallets may abandon without claiming ownership verification.
      if (!disconnected && !walletReady) {
        return false;
      }
      if (!disconnected && persistedClient && expectedAddress !== persistedClient) {
        return false;
      }

      abandoningRef.current = true;
      try {
        let handledVerifiedResult = false;
        if (
          !disconnected &&
          walletReady &&
          expectedAddress &&
          persistedClient
        ) {
          try {
            const server = getSorobanServer();
            const polled = await pollTransactionStatus(hash, server);
            if (!mountedRef.current) {
              return false;
            }
            if (
              wallet.address !== expectedAddress ||
              wallet.networkPassphrase !== expectedPassphrase ||
              !wallet.isConnected ||
              !wallet.isTestnet
            ) {
              return false;
            }
            if (
              polled.status === "confirmed" ||
              polled.status === "failed"
            ) {
              try {
                const verified = await verifyRecoveredCreateAgreement(
                  hash,
                  server,
                  persistedClient as string,
                );
                if (!mountedRef.current) {
                  return false;
                }
                if (
                  wallet.address !== expectedAddress ||
                  wallet.networkPassphrase !== expectedPassphrase ||
                  !wallet.isConnected ||
                  !wallet.isTestnet
                ) {
                  return false;
                }
                if (
                  verified.status === "confirmed" ||
                  verified.status === "failed"
                ) {
                  handledVerifiedResult = true;
                  if (verified.status === "confirmed") {
                    const nextResult: CreateAgreementResult = {
                      status: "confirmed",
                      hash: verified.hash,
                      ledger: verified.ledger,
                      returnValue: verified.returnValue,
                      agreementId: verified.agreementId,
                    };
                    if (mountedRef.current) {
                      setResult(nextResult);
                      setAgreementId(verified.agreementId);
                      setError(null);
                      setErrorType(null);
                      setErrorHash(null);
                      setAbandonedHash(null);
                      setAbandonmentNotice(null);
                    }
                  } else {
                    if (mountedRef.current) {
                      setResult(verified);
                      setError(null);
                      setErrorType(null);
                      setErrorHash(null);
                      setAbandonedHash(null);
                      setAbandonmentNotice(null);
                    }
                  }
                  try {
                    const scope = getAgreementStorageScope();
                    const cleared = clearPendingCreateAgreement({
                      scope,
                      expectedHash: hash,
                    });
                    if (cleared.ok) {
                      releaseRetainedCreateAgreementLock(hash);
                    }
                  } catch {
                    // Ignore storage cleanup failures.
                  }
                  return false;
                }
              } catch {
                if (
                  wallet.address !== expectedAddress ||
                  wallet.networkPassphrase !== expectedPassphrase ||
                  !wallet.isConnected ||
                  !wallet.isTestnet
                ) {
                  return false;
                }
                // RPC or verification errors do not become verified failures.
                // Continue with the user-confirmed abandonment.
              }
            }
            if (
              polled.status !== "pending" &&
              !handledVerifiedResult
            ) {
              return false;
            }
          } catch {
            if (
              wallet.address !== expectedAddress ||
              wallet.networkPassphrase !== expectedPassphrase ||
              !wallet.isConnected ||
              !wallet.isTestnet
            ) {
              return false;
            }
            // RPC errors are handled as a user-confirmed override, not a failure.
          }
        }

        const retainedBeforeClear = getRetainedCreateAgreement();
        if (retainedBeforeClear !== null && retainedBeforeClear.hash !== hash) {
          return false;
        }

        let scope: PendingCreateAgreementScope | null = null;
        try {
          scope = getAgreementStorageScope();
        } catch {
          if (
            retainedBeforeClear !== null &&
            retainedBeforeClear.contractId !== null &&
            retainedBeforeClear.networkPassphrase !== null
          ) {
            scope = {
              contractId: retainedBeforeClear.contractId,
              networkPassphrase: retainedBeforeClear.networkPassphrase,
            };
          }
        }
        if (scope === null) {
          return false;
        }
        const cleared = clearPendingCreateAgreement({
          scope,
          expectedHash: hash,
        });
        if (!cleared.ok) {
          return false;
        }

        if (retainedBeforeClear !== null) {
          try {
            releaseRetainedCreateAgreementLock(hash);
          } catch {
            // The registry state is preserved by the safe release helper.
          }
        }

        if (mountedRef.current) {
          setResult(null);
          setError(null);
          setErrorType(null);
          setErrorHash(null);
          setAgreementId(null);
          setAbandonedHash(hash);
          setAbandonmentNotice(
            `Pending transaction ${hash} was abandoned.`,
          );
        }
        return true;
      } finally {
        abandoningRef.current = false;
      }
    },
    [
      result,
      wallet.isConnected,
      wallet.address,
      wallet.networkPassphrase,
      wallet.isTestnet,
    ],
  );

  const recheckPending = checkPendingStatus;

  const reset = useCallback(() => {
    if (result?.status === "pending" || getRetainedCreateAgreement() !== null) {
      return;
    }
    setResult(null);
    setError(null);
    setErrorType(null);
    setErrorHash(null);
    setAgreementId(null);
    setAbandonedHash(null);
    setAbandonmentNotice(null);
  }, [result]);

  const clearError = useCallback(() => {
    setError(null);
    setErrorType(null);
    setErrorHash(null);
  }, []);

  const retainedCreateAgreement = getRetainedCreateAgreement();
  const isRetainedRecovery =
    result?.status === "pending" &&
    retainedCreateAgreement !== null &&
    retainedCreateAgreement.hash === result.hash;

  return {
    isSubmitting,
    isCheckingStatus,
    isRetainedRecovery,
    result,
    error,
    errorType,
    errorHash,
    agreementId,
    abandonedHash,
    abandonmentNotice,
    create,
    checkPendingStatus,
    recheckPending,
    abandonPending,
    reset,
    clearError,
  };
}
