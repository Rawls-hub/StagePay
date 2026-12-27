"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import type { WalletContextValue, WalletState } from "@/types/wallet";
import {
  connectFreighterWallet,
  createWalletWatcher,
  disconnectFreighterWallet,
  isFreighterAllowed,
  isFreighterInstalled,
  isSameFreighterWallet,
  readFreighterWallet,
} from "@/services/wallet";

const expectedTestnetPassphrase =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE ??
  "Test SDF Network ; September 2015";

// Freighter may update its permission state asynchronously after disconnect().
// Poll for a bounded time instead of checking once.
const REVOCATION_TIMEOUT_MS = 400;
const REVOCATION_POLL_INTERVAL_MS = 50;

const initialState: WalletState = {
  isInstalled: null,
  isConnected: false,
  address: null,
  network: null,
  networkPassphrase: null,
  isTestnet: false,
  isConnecting: false,
  isDisconnecting: false,
  error: null,
};

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<WalletState>(initialState);
  const watcherStopRef = useRef<(() => void) | null>(null);
  const allowWatcherUpdatesRef = useRef(true);
  const watcherGenerationRef = useRef(0);
  const preserveDisconnectErrorRef = useRef(false);
  const disconnectErrorRef = useRef<string | null>(null);

  const stopWatcher = useCallback(() => {
    if (watcherStopRef.current) {
      watcherStopRef.current();
      watcherStopRef.current = null;
    }
  }, []);

  const applyWallet = useCallback(
    (
      wallet: {
        address: string;
        network: string;
        networkPassphrase: string;
      },
      preserveError = false,
      preservedError: string | null = null,
    ) => {
      const isTestnet = wallet.networkPassphrase === expectedTestnetPassphrase;
      setState((previous) => ({
        ...previous,
        isInstalled: true,
        isConnected: true,
        address: wallet.address,
        network: wallet.network,
        networkPassphrase: wallet.networkPassphrase,
        isTestnet,
        error: preserveError
          ? (preservedError ?? previous.error)
          : isTestnet
            ? null
            : "Freighter is connected, but it is not on Stellar Testnet. Switch Freighter to Testnet.",
      }));
    },
    [],
  );

  const startWatcher = useCallback(() => {
    stopWatcher();
    const generation = ++watcherGenerationRef.current;
    watcherStopRef.current = createWalletWatcher((wallet, error) => {
      if (generation !== watcherGenerationRef.current) {
        return;
      }
      if (!allowWatcherUpdatesRef.current) {
        return;
      }

      if (error) {
        setState((previous) => ({ ...previous, error }));
        return;
      }

      if (!wallet) {
        stopWatcher();
        setState((previous) => ({
          ...previous,
          isConnected: false,
          address: null,
          network: null,
          networkPassphrase: null,
          isTestnet: false,
        }));
        return;
      }

      applyWallet(wallet, preserveDisconnectErrorRef.current, disconnectErrorRef.current);
      preserveDisconnectErrorRef.current = false;
      disconnectErrorRef.current = null;
    });
  }, [applyWallet, stopWatcher]);

  const refresh = useCallback(async () => {
    allowWatcherUpdatesRef.current = true;
    preserveDisconnectErrorRef.current = false;
    disconnectErrorRef.current = null;
    setState((previous) => ({ ...previous, error: null }));

    try {
      const installed = await isFreighterInstalled();
      setState((previous) => ({ ...previous, isInstalled: installed }));

      if (!installed) {
        stopWatcher();
        setState((previous) => ({
          ...previous,
          isConnected: false,
          address: null,
          network: null,
          networkPassphrase: null,
          isTestnet: false,
        }));
        return;
      }

      const wallet = await readFreighterWallet();
      if (!wallet) {
        stopWatcher();
        setState((previous) => ({
          ...previous,
          isConnected: false,
          address: null,
          network: null,
          networkPassphrase: null,
          isTestnet: false,
        }));
        return;
      }

      applyWallet(wallet);
      startWatcher();
    } catch (error) {
      stopWatcher();
      setState((previous) => ({
        ...previous,
        isConnected: false,
        address: null,
        network: null,
        networkPassphrase: null,
        isTestnet: false,
        error: error instanceof Error ? error.message : "Could not read wallet state.",
      }));
    }
  }, [applyWallet, startWatcher, stopWatcher]);

  const connect = useCallback(async () => {
    allowWatcherUpdatesRef.current = true;
    preserveDisconnectErrorRef.current = false;
    disconnectErrorRef.current = null;
    setState((previous) => ({ ...previous, isConnecting: true, error: null }));

    try {
      const wallet = await connectFreighterWallet();
      applyWallet(wallet);
      startWatcher();
    } catch (error) {
      setState((previous) => ({
        ...previous,
        error: error instanceof Error ? error.message : "Could not connect the wallet.",
      }));
    } finally {
      setState((previous) => ({ ...previous, isConnecting: false }));
    }
  }, [applyWallet, startWatcher]);

  const disconnect = useCallback(async () => {
    if (!state.isConnected || !state.address || !state.networkPassphrase) {
      return;
    }

    const connectedAddress = state.address;
    const connectedPassphrase = state.networkPassphrase;

    allowWatcherUpdatesRef.current = false;
    setState((previous) => ({ ...previous, isDisconnecting: true, error: null }));
    stopWatcher();

    let activeWallet: Awaited<ReturnType<typeof readFreighterWallet>> = null;
    try {
      activeWallet = await readFreighterWallet();
      if (!activeWallet || !isSameFreighterWallet(
        { address: connectedAddress, networkPassphrase: connectedPassphrase },
        activeWallet,
      )) {
        throw new Error(
          "Freighter's active account or network differs from the connected wallet. Switch Freighter to the connected account and network, then try again.",
        );
      }

      await disconnectFreighterWallet();

      // disconnect() is a request; revocation is confirmed only when Freighter
      // reports the site is no longer allowed and the connected account is no
      // longer readable. These checks may lag behind the request, so poll.
      // An exception from isFreighterAllowed() is NOT evidence of revocation:
      // keep the error and keep polling.
      let revoked = false;
      let verificationError: Error | null = null;

      const checkRevocation = async (): Promise<boolean> => {
        let stillAllowed = false;
        let allowedKnown = false;
        let allowedError: unknown = null;
        try {
          stillAllowed = await isFreighterAllowed();
          allowedKnown = true;
        } catch (error) {
          allowedError = error;
        }

        let stillConnected = false;
        try {
          const walletAfterDisconnect = await readFreighterWallet();
          stillConnected =
            !!walletAfterDisconnect && walletAfterDisconnect.address === connectedAddress;
        } catch {
          // Freighter may be locked or unreadable here; treat as not connected.
          stillConnected = false;
        }

        if (allowedError) {
          verificationError =
            allowedError instanceof Error
              ? allowedError
              : new Error(String(allowedError));
          return false;
        }

        verificationError = null;
        return allowedKnown && !stillAllowed && !stillConnected;
      };

      const deadline = Date.now() + REVOCATION_TIMEOUT_MS;
      while (Date.now() <= deadline) {
        if (await checkRevocation()) {
          revoked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, REVOCATION_POLL_INTERVAL_MS));
      }

      // Final attempt catches revocation that completes during the last interval.
      if (!revoked && (await checkRevocation())) {
        revoked = true;
      }

      if (!revoked) {
        if (verificationError) {
          throw verificationError;
        }
        throw new Error("Freighter did not confirm revocation. The wallet remains authorised.");
      }

      setState((previous) => ({
        ...previous,
        isConnected: false,
        address: null,
        network: null,
        networkPassphrase: null,
        isTestnet: false,
        isDisconnecting: false,
        error: null,
      }));
    } catch (error) {
      const sameActiveWallet =
        !!activeWallet &&
        isSameFreighterWallet(
          { address: connectedAddress, networkPassphrase: connectedPassphrase },
          activeWallet,
        );

      if (sameActiveWallet) {
        allowWatcherUpdatesRef.current = true;
        preserveDisconnectErrorRef.current = true;
        disconnectErrorRef.current =
          error instanceof Error ? error.message : "Could not disconnect the wallet.";
      }

      setState((previous) => ({
        ...previous,
        isDisconnecting: false,
        error: error instanceof Error ? error.message : "Could not disconnect the wallet.",
      }));

      if (sameActiveWallet) {
        startWatcher();
      }
    }
  }, [state.isConnected, state.address, state.networkPassphrase, stopWatcher, startWatcher]);

  const clearError = useCallback(() => {
    setState((previous) => ({ ...previous, error: null }));
  }, []);

  useEffect(() => {
    void refresh();
    return () => stopWatcher();
  }, [refresh, stopWatcher]);

  const value: WalletContextValue = {
    ...state,
    connect,
    disconnect,
    refresh,
    clearError,
  };

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet() {
  const context = useContext(WalletContext);
  if (!context) {
    throw new Error("useWallet must be used within a WalletProvider.");
  }
  return context;
}