import type { ReactNode } from "react";
import { ShieldIcon } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { navItems } from "./nav-items";
import { WalletPlaceholder } from "./wallet-placeholder";
import { Wordmark } from "./wordmark";

const activeHref = "#overview";

export type AppShellProps = {
  children: ReactNode;
};

export function AppShell({ children }: AppShellProps) {
  return (
    <div className="min-h-screen bg-canvas text-ink lg:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-control focus:bg-ink focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-cobalt focus-visible:ring-offset-2"
      >
        Skip to main content
      </a>

      <aside className="hidden w-72 shrink-0 flex-col border-r border-white/10 bg-sidebar px-5 py-6 text-[#f4f1e8] lg:sticky lg:top-0 lg:flex lg:h-screen lg:overflow-y-auto">
        <div className="px-2">
          <Wordmark tone="light" />
        </div>

        <p className="mt-8 px-2 text-[11px] font-semibold tracking-[0.2em] text-sidebar-muted uppercase">
          Workspace
        </p>

        <nav aria-label="Primary" className="mt-3 flex-1">
          <ul className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = item.href === activeHref;

              return (
                <li key={item.label}>
                  <a
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "group flex items-center gap-3 rounded-control px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-light focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar",
                      isActive
                        ? "bg-white/10 text-white"
                        : "text-sidebar-muted hover:bg-white/5 hover:text-white",
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-[18px]",
                        isActive
                          ? "text-emerald-light"
                          : "text-sidebar-muted group-hover:text-white",
                      )}
                    />
                    <span>{item.label}</span>
                    {isActive ? (
                      <span
                        aria-hidden="true"
                        className="ml-auto size-1.5 rounded-full bg-emerald-light"
                      />
                    ) : null}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="mt-8">
          <WalletPlaceholder tone="dark" />
        </div>

        <div className="mt-5 flex items-start gap-2.5 border-t border-white/10 px-2 pt-5 text-xs leading-5 text-sidebar-muted">
          <ShieldIcon className="mt-0.5 size-4 text-emerald-light" />
          <p>Stellar Testnet only. Agreement data is read live from the deployed contract.</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-line bg-canvas px-4 py-3 sm:px-6 lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <Wordmark />
            <WalletPlaceholder compact />
          </div>

          <nav
            aria-label="Primary mobile"
            className="no-scrollbar -mx-1 mt-3 overflow-x-auto"
          >
            <ul className="flex min-w-max items-center gap-1 px-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = item.href === activeHref;

                return (
                  <li key={item.label}>
                    <a
                      href={item.href}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
                        isActive
                          ? "bg-ink text-[#fbfaf6]"
                          : "text-ink-muted hover:bg-surface hover:text-ink",
                      )}
                    >
                      <Icon className="size-4" />
                      <span>{item.label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 py-7 outline-none sm:px-6 sm:py-9 lg:px-10 lg:py-11"
        >
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>

        <footer className="border-t border-line px-4 py-5 text-xs leading-5 text-ink-muted sm:px-6 lg:px-10">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <p>StagePay · Milestone escrow on Stellar Testnet.</p>
            <p>Overview cards are sample data. Agreement data is read live from the contract.</p>
          </div>
        </footer>
      </div>
    </div>
  );
}
