"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { getAccounting } from "@/services/agreement-reads";
import type { Accounting } from "@/types/agreement";

export interface AgreementAccountingState {
  accounting: Accounting | null;
  error: string | null;
  isLoading: boolean;
  refresh: () => Promise<void>;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "An unexpected error occurred.";
}

/** Load and refresh per-agreement on-chain accounting for the selected ID. */
export function useAgreementAccounting(
  selectedId: string | null,
): AgreementAccountingState {
  const [accounting, setAccounting] = useState<Accounting | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(false);
  const selectedIdRef = useRef<string | null>(selectedId);
  const requestIdRef = useRef<number>(0);

  useEffect(() => {
    mountedRef.current = true;
    selectedIdRef.current = selectedId;
    return () => {
      mountedRef.current = false;
    };
  }, [selectedId]);

  const load = useCallback(async (id: string) => {
    const requestId = ++requestIdRef.current;
    if (mountedRef.current) {
      setIsLoading(true);
      setError(null);
    }
    try {
      const result = await getAccounting(id);
      if (
        !mountedRef.current ||
        requestIdRef.current !== requestId ||
        selectedIdRef.current !== id
      ) {
        return;
      }
      setAccounting(result.status === "found" ? result.value : null);
      setError(null);
    } catch (caught) {
      if (
        mountedRef.current &&
        requestIdRef.current === requestId &&
        selectedIdRef.current === id
      ) {
        setAccounting(null);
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
    }
  }, []);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    if (!selectedId) {
      requestIdRef.current += 1;
      setAccounting(null);
      setError(null);
      setIsLoading(false);
      return;
    }
    setAccounting(null);
    setError(null);
    const timer = setTimeout(() => {
      void load(selectedId);
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedId, load]);

  const refresh = useCallback(async () => {
    const id = selectedIdRef.current;
    if (!id) {
      return;
    }
    await load(id);
  }, [load]);

  return { accounting, error, isLoading, refresh };
}
