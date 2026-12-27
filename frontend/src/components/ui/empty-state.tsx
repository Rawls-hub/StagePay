import type { ReactNode } from "react";
import { InboxIcon } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

export type EmptyStateProps = {
  title: string;
  description: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center rounded-card border border-dashed border-line-strong bg-surface/70 px-6 py-12 text-center sm:py-14",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-2xl border border-line bg-canvas text-cobalt"
      >
        {icon ?? <InboxIcon className="size-5" />}
      </div>
      <h3 className="mt-4 font-display text-xl leading-snug text-ink">
        {title}
      </h3>
      <p className="mt-2 max-w-md text-sm leading-6 text-ink-muted">
        {description}
      </p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
