import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/cn";

/**
 * Tables scroll horizontally rather than shrinking text on a narrow screen, and
 * the wrapper is focusable so the scroll region is reachable by keyboard.
 */
export function TableWrap({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      tabIndex={0}
      role="region"
      className={cn("-mx-px overflow-x-auto rounded-lg focus-visible:outline-offset-0", className)}
    >
      {children}
    </div>
  );
}

export function Table({ className, ...props }: ComponentProps<"table">) {
  return <table {...props} className={cn("w-full min-w-full text-sm", className)} />;
}

export function THead({ className, ...props }: ComponentProps<"thead">) {
  return <thead {...props} className={cn("bg-surface-subtle", className)} />;
}

export function TH({
  className,
  numeric,
  ...props
}: ComponentProps<"th"> & { numeric?: boolean }) {
  return (
    <th
      scope="col"
      {...props}
      className={cn(
        "whitespace-nowrap border-b border-line px-3 py-2.5 text-left text-[0.6875rem] font-semibold uppercase tracking-[0.07em] text-ink-subtle",
        numeric && "text-right",
        className,
      )}
    />
  );
}

export function TBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody {...props} className={cn("divide-y divide-[var(--border)]", className)} />;
}

export function TR({ className, ...props }: ComponentProps<"tr">) {
  return <tr {...props} className={cn("transition-colors hover:bg-surface-subtle", className)} />;
}

export function TD({
  className,
  numeric,
  ...props
}: ComponentProps<"td"> & { numeric?: boolean }) {
  return (
    <td
      {...props}
      className={cn(
        "px-3 py-2.5 align-middle text-ink",
        numeric && "text-right tabular",
        className,
      )}
    />
  );
}

export function TableEmpty({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-10 text-center text-[0.8125rem] text-ink-muted">
        {children}
      </td>
    </tr>
  );
}

/** Small caption under a table: totals, scope, last refresh. */
export function TableNote({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      {...props}
      className={cn("px-4 py-2.5 text-[0.75rem] text-ink-subtle sm:px-5", className)}
    />
  );
}
