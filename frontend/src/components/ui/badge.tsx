import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeTone = "neutral" | "success" | "warning" | "info" | "danger";

const toneClasses: Record<BadgeTone, string> = {
  neutral: "border-line bg-canvas text-ink-muted",
  success: "border-emerald-border bg-emerald-soft text-emerald",
  warning: "border-amber-border bg-amber-soft text-amber",
  info: "border-cobalt-border bg-cobalt-soft text-cobalt",
  danger: "border-danger-border bg-danger-soft text-danger",
};

const dotClasses: Record<BadgeTone, string> = {
  neutral: "bg-ink-muted/60",
  success: "bg-emerald",
  warning: "bg-amber",
  info: "bg-cobalt",
  danger: "bg-danger",
};

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: BadgeTone;
  dot?: boolean;
};

export function Badge({
  children,
  tone = "neutral",
  dot = true,
  className,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap",
        toneClasses[tone],
        className,
      )}
      {...props}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className={cn("size-1.5 rounded-full", dotClasses[tone])}
        />
      ) : null}
      {children}
    </span>
  );
}
