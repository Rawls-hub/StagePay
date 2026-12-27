"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { Agreement, Milestone } from "@/types/agreement";
import {
  getAgreement,
  getMilestones,
  type AgreementReadResult,
} from "@/services/agreement-reads";

export type AgreementDetailsStatus =
  | "idle"
  | "loading"
  | "success"
  | "not_found"
  | "error";

export interface AgreementDetailsState {
  status: AgreementDetailsStatus;
  agreement: Agreement | null;
  milestones: Milestone[];
  error: string | null;
  isLoading: boolean;
}

export interface AgreementDetailsActions {
  refresh: () => Promise<void>;
}

export type AgreementDetails = AgreementDetailsState & AgreementDetailsActions;

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "An unexpected error occurred.";
}

export function useAgreementDetails(
  selectedId: string | null,
): AgreementDetails {
  const [status, setStatus] = useState<AgreementDetailsStatus>("idle");
  const [agreement, setAgreement] = useState<Agreement | null>(null);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(false);
  const loadingCountRef = useRef<number>(0);
  const requestIdRef = useRef<number>(0);
  const selectedIdRef = useRef<string | null>(selectedId);

  const load = useCallback(
    async (id: string) => {
      const requestId = ++requestIdRef.current;
      loadingCountRef.current += 1;
      if (mountedRef.current) {
        setStatus("loading");
        setIsLoading(true);
        setError(null);
        setAgreement(null);
        setMilestones([]);
      }

      try {
        const agreementResult: AgreementReadResult<Agreement> =
          await getAgreement(id);
        if (
          !mountedRef.current ||
          requestIdRef.current !== requestId ||
          selectedIdRef.current !== id
        ) {
          return;
        }

        if (agreementResult.status === "not_found") {
          setStatus("not_found");
          setAgreement(null);
          setMilestones([]);
          setError(null);
          return;
        }

        const milestonesResult: AgreementReadResult<Milestone[]> =
          await getMilestones(id);
        if (
          !mountedRef.current ||
          requestIdRef.current !== requestId ||
          selectedIdRef.current !== id
        ) {
          return;
        }

        if (milestonesResult.status === "not_found") {
          setStatus("not_found");
          setAgreement(null);
          setMilestones([]);
          setError(null);
          return;
        }

        setStatus("success");
        setAgreement(agreementResult.value);
        setMilestones(milestonesResult.value);
        setError(null);
      } catch (caught) {
        if (
          mountedRef.current &&
          requestIdRef.current === requestId &&
          selectedIdRef.current === id
        ) {
          setStatus("error");
          setAgreement(null);
          setMilestones([]);
          setError(toErrorMessage(caught));
        }
      } finally {
        if (
          mountedRef.current &&
          requestIdRef.current === requestId &&
          selectedIdRef.current === id
        ) {
          setIsLoading(false);
        }
        loadingCountRef.current = Math.max(0, loadingCountRef.current - 1);
      }
    },
    [],
  );

  const refresh = useCallback(async () => {
    const id = selectedIdRef.current;
    if (!id) {
      return;
    }
    if (loadingCountRef.current > 0) {
      return;
    }
    await load(id);
  }, [load]);

  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(() => {
      const id = selectedId;
      selectedIdRef.current = id;
      if (!id) {
        setStatus("idle");
        setAgreement(null);
        setMilestones([]);
        setError(null);
        setIsLoading(false);
        return;
      }
      void load(id);
    }, 0);
    return () => {
      clearTimeout(timer);
      mountedRef.current = false;
    };
  }, [selectedId, load]);

  return {
    status,
    agreement,
    milestones,
    error,
    isLoading,
    refresh,
  };
}