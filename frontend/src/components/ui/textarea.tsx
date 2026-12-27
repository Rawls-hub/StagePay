import type { TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label?: string;
  hint?: string;
  error?: string;
};

const baseClasses =
  "min-h-28 w-full resize-y rounded-control border bg-surface-strong px-3.5 py-3 text-sm leading-6 text-ink shadow-control outline-none placeholder:text-ink-muted/70 disabled:cursor-not-allowed disabled:bg-canvas disabled:text-ink-muted";

export function Textarea({
  id,
  label,
  hint,
  error,
  className,
  rows = 4,
  ...props
}: TextareaProps) {
  const describedBy = id
    ? error
      ? `${id}-error`
      : hint
        ? `${id}-hint`
        : undefined
    : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
      ) : null}
      <textarea
        id={id}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(
          baseClasses,
          error
            ? "border-danger focus-visible:border-danger focus-visible:ring-2 focus-visible:ring-danger/20"
            : "border-line-strong focus-visible:border-cobalt focus-visible:ring-2 focus-visible:ring-cobalt/20",
          className,
        )}
        {...props}
      />
      {error ? (
        <p id={id ? `${id}-error` : undefined} className="text-xs leading-5 font-medium text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={id ? `${id}-hint` : undefined} className="text-xs leading-5 text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
