import Link from "next/link";
import { cn } from "@/lib/utils";

export type WordmarkProps = {
  tone?: "dark" | "light";
  className?: string;
};

export function Wordmark({ tone = "dark", className }: WordmarkProps) {
  const isLight = tone === "light";

  return (
    <Link
      href="/"
      aria-label="StagePay home"
      className={cn(
        "inline-flex items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
        isLight
          ? "focus-visible:ring-emerald-light focus-visible:ring-offset-sidebar"
          : "focus-visible:ring-cobalt focus-visible:ring-offset-canvas",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-8 items-center justify-center rounded-[0.6rem] border",
          isLight
            ? "border-white/15 bg-white/10"
            : "border-ink bg-ink",
        )}
      >
        <span className="flex flex-col gap-[3px]">
          <span className="block h-[3px] w-4 rounded-full bg-emerald-light" />
          <span
            className={cn(
              "block h-[3px] w-3 rounded-full",
              isLight ? "bg-white/85" : "bg-[#fbfaf6]",
            )}
          />
          <span
            className={cn(
              "block h-[3px] w-2 rounded-full",
              isLight ? "bg-white/50" : "bg-[#fbfaf6]/60",
            )}
          />
        </span>
      </span>
      <span
        className={cn(
          "font-display text-[1.35rem] leading-none font-semibold tracking-[-0.02em]",
          isLight ? "text-white" : "text-ink",
        )}
      >
        StagePay
      </span>
    </Link>
  );
}
