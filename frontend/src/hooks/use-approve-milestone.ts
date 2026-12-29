"use client";

import { StrKey } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  approveMilestone,
  type ApprovalAgreement,
  type ApprovalMilestone,
  type ApproveMilestoneResult,
} from "@/services/approve-milestone";
import {
  ContractTransactionError,
  type ConnectedWallet,
} from "@/services/transactions";
import { useWallet } from "./use-wallet";

export interface UseApproveMilestoneState {
  isSubmitting: boolean;
  result: ApproveMilestoneResult | null;
  error: string | null;
  errorType: string | null;
  errorHash: string | null;
}

export interface UseApproveMilestoneActions {
  approve: (
    id: string,
    index: number,
    agreement: ApprovalAgreement,
    milestone: ApprovalMilestone,
  ) => Promise<ApproveMilestoneResult | null>;
  reset: () => void;
  clearError: () => void;
}

export type UseApproveMilestone = UseApproveMilestoneState &
  UseApproveMilestoneActions;

const PENDING_ERROR =
  "An approval transaction is still pending. Check its transaction hash before trying again.";

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "An unexpected error occurred.";
}

export function useApproveMilestone(): UseApproveMilestone {
  const wallet = useWallet();
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [result, setResult] = useState<ApproveMilestoneResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorType, setErrorType] = useState<string | null>(null);
  const [errorHash, setErrorHash] = useState<string | null>(null);

  const mountedRef = useRef<boolean>(true);
  const submittingRef = useRef<boolean>(false);
  const pendingHashRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const approve = useCallback(
    async (
      id: string,
      index: number,
      agreement: ApprovalAgreement,
      milestone: ApprovalMilestone,
    ): Promise<ApproveMilestoneResult | null> => {
      if (submittingRef.current) {
        return null;
      }
      if (pendingHashRef.current !== null) {
        if (mountedRef.current) {
          setError(PENDING_ERROR);
          setErrorType(null);
          setErrorHash(pendingHashRef.current);
        }
        return null;
      }

      if (!wallet.isConnected || !wallet.address) {
        if (mountedRef.current) {
          setError("Connect a Freighter wallet before approving a milestone.");
          setErrorType(null);
          setErrorHash(null);
        }
        return null;
      }
      if (!StrKey.isValidEd25519PublicKey(wallet.address)) {
        if (mountedRef.current) {
          setError(
            "Connect a valid Freighter wallet before approving a milestone.",
          );
          setErrorType(null);
          setErrorHash(null);
        }
        return null;
      }
      if (
        !wallet.isTestnet ||
        !wallet.networkPassphrase ||
        wallet.networkPassphrase.length === 0
      ) {
        if (mountedRef.current) {
          setError(
            "Switch Freighter to Stellar Testnet before approving a milestone.",
          );
          setErrorType(null);
          setErrorHash(null);
        }
        return null;
      }

      const connectedWallet: ConnectedWallet = {
        address: wallet.address,
        networkPassphrase: wallet.networkPassphrase,
      };

      submittingRef.current = true;
      if (mountedRef.current) {
        setIsSubmitting(true);
        setError(null);
        setErrorType(null);
        setErrorHash(null);
      }

      try {
        const serviceResult = await approveMilestone(
          id,
          index,
          connectedWallet,
          agreement,
          milestone,
        );

        if (serviceResult.status === "pending") {
          pendingHashRef.current = serviceResult.hash;
        } else {
          pendingHashRef.current = null;
        }

        if (mountedRef.current) {
          setResult(serviceResult);
          setError(null);
          setErrorType(null);
          setErrorHash(null);
        }
        return serviceResult;
      } catch (caught) {
        pendingHashRef.current = null;
        const transactionError =
          caught instanceof ContractTransactionError ? caught : null;

        if (mountedRef.current) {
          setResult(null);
          setError(toErrorMessage(caught));
          if (transactionError !== null) {
            setErrorType(transactionError.kind);
            setErrorHash(transactionError.hash ?? null);
          } else {
            setErrorType(null);
            setErrorHash(null);
          }
        }
        return null;
      } finally {
        submittingRef.current = false;
        if (mountedRef.current) {
          setIsSubmitting(false);
        }
      }
    },
    [
      wallet.isConnected,
      wallet.address,
      wallet.isTestnet,
      wallet.networkPassphrase,
    ],
  );

  const reset = useCallback(() => {
    if (submittingRef.current || pendingHashRef.current !== null) {
      return;
    }
    setResult(null);
    setError(null);
    setErrorType(null);
    setErrorHash(null);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    setErrorType(null);
    setErrorHash(null);
  }, []);

  return {
    isSubmitting,
    result,
    error,
    errorType,
    errorHash,
    approve,
    reset,
    clearError,
  };
}
