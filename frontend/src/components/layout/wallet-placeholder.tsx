"use client";

import { WalletIcon } from "@/components/ui/icons";
import { Button, buttonStyles } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useWallet } from "@/hooks/use-wallet";

type WalletPlaceholderProps = {
  tone?: "light" | "dark";
  compact?: boolean;
};

function shortenAddress(address: string) {
  if (address.length <= 12) {
    return address;
  }

  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function WalletPlaceholder({ tone = "light", compact = false }: WalletPlaceholderProps) {
  const {
    isInstalled,
    isConnected,
    address,
    network,
    isTestnet,
    isConnecting,
    isDisconnecting,
    error,
    connect,
    disconnect,
    clearError,
  } = useWallet();

  const isDark = tone === "dark";

  if (compact) {
    if (isConnected && address) {
      return (
        <div
          title={address}
          className="flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink-muted sm:gap-2 sm:px-3 sm:text-xs"
        >
          <span
            aria-hidden="true"
            className={cn("size-1.5 rounded-full", isTestnet ? "bg-emerald" : "bg-amber")}
          />
          <WalletIcon className="size-3.5" />
          <span className="sm:hidden">Wallet</span>
          <span className="hidden sm:inline">{shortenAddress(address)}</span>
        </div>
      );
    }

    if (isInstalled === false) {
      return (
        <a
          href="https://www.freighter.app/"
          target="_blank"
          rel="noreferrer"
          className="flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink-muted sm:gap-2 sm:px-3 sm:text-xs"
        >
          <WalletIcon className="size-3.5" />
          <span className="sm:hidden">Install</span>
          <span className="hidden sm:inline">Install Freighter</span>
        </a>
      );
    }

    return (
      <button
        type="button"
        onClick={() => void connect()}
        disabled={isConnecting}
        className="flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink-muted transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-60 sm:gap-2 sm:px-3 sm:text-xs"
      >
        <span
          aria-hidden="true"
          className={cn("size-1.5 rounded-full", isConnecting ? "bg-cobalt" : "bg-amber")}
        />
        <WalletIcon className="size-3.5" />
        <span className="sm:hidden">Wallet</span>
        <span className="hidden sm:inline">
          {isConnecting ? "Connecting..." : "Connect wallet"}
        </span>
      </button>
    );
  }

  const statusLabel = (() => {
    if (isInstalled === null) {
      return "Checking...";
    }
    if (isInstalled === false) {
      return "Not detected";
    }
    if (isConnected && address) {
      return isTestnet ? "Connected to Testnet" : "Wrong network";
    }
    return "Not connected";
  })();

  return (
    <div
      className={cn(
        "rounded-card border p-4",
        isDark ? "border-white/10 bg-white/5" : "border-line bg-surface",
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          className={cn(
            "flex size-8 items-center justify-center rounded-full",
            isDark ? "bg-white/10 text-emerald-light" : "bg-canvas text-emerald",
          )}
        >
          <WalletIcon className="size-4" />
        </span>
        <div className="min-w-0">
          <p
            className={cn(
              "text-xs font-semibold",
              isDark ? "text-white" : "text-ink",
            )}
          >
            Wallet
          </p>
          <p
            className={cn(
              "truncate text-xs",
              isDark ? "text-sidebar-muted" : "text-ink-muted",
            )}
          >
            {statusLabel}
          </p>
        </div>
      </div>

      {isConnected && address ? (
        <div className="mt-3.5 space-y-1.5 rounded-control border border-line bg-canvas px-3 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-muted">Public key</span>
            <span className="font-mono text-ink" title={address}>
              {shortenAddress(address)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-muted">Network</span>
            <span className={cn("font-medium", isTestnet ? "text-emerald" : "text-amber")}>
              {network ?? "Unknown"}
            </span>
          </div>
          {!isTestnet ? (
            <p className="border-t border-line pt-2 text-[11px] leading-4 text-amber">
              Switch Freighter to Stellar Testnet before using StagePay.
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p
          className={cn(
            "mt-3 rounded-control border px-3 py-2 text-[11px] leading-4",
            isDark
              ? "border-danger-border/40 bg-danger-soft/10 text-danger"
              : "border-danger-border bg-danger-soft text-danger",
          )}
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <div className="mt-3.5">
        {isInstalled === false ? (
          <a
            href="https://www.freighter.app/"
            target="_blank"
            rel="noreferrer"
            className={buttonStyles({
              variant: "secondary",
              size: "sm",
              className: "w-full",
            })}
          >
            <WalletIcon className="size-3.5" />
            Install Freighter
          </a>
        ) : isConnected ? (
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => void disconnect()}
            disabled={isDisconnecting}
          >
            <WalletIcon className="size-3.5" />
            {isDisconnecting ? "Disconnecting..." : "Disconnect"}
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            onClick={() => void connect()}
            disabled={isConnecting || isInstalled === null}
          >
            <WalletIcon className="size-3.5" />
            {isConnecting ? "Connecting..." : "Connect wallet"}
          </Button>
        )}
      </div>

      {error ? (
        <button
          type="button"
          onClick={clearError}
          className={cn(
            "mt-2 text-[11px] font-medium underline underline-offset-2",
            isDark ? "text-sidebar-muted" : "text-ink-muted",
          )}
        >
          Dismiss message
        </button>
      ) : null}

      <p
        className={cn(
          "mt-2.5 text-[11px] leading-4",
          isDark ? "text-sidebar-muted" : "text-ink-muted",
        )}
      >
        {isInstalled === false
          ? "Freighter is required for wallet access."
          : "Connection state is shared across this app."}
      </p>
    </div>
  );
}