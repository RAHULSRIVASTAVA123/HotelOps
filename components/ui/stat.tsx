import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

export type StatTone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";

const ACCENTS: Record<StatTone, string> = {
  neutral: "text-ink",
  brand: "text-brand-text",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  info: "text-info",
};

/**
 * One number with its definition. Every tile on the command centre links to the
 * list it was counted from, so a figure can always be checked (FR-16).
 */
export function StatTile({
  label,
  value,
  caption,
  tone = "neutral",
  href,
  icon,
}: {
  label: ReactNode;
  value: ReactNode;
  caption?: ReactNode;
  tone?: StatTone;
  href?: string;
  icon?: ReactNode;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
          {label}
        </p>
        {icon ? <span className="text-ink-subtle">{icon}</span> : null}
      </div>
      <p className={cn("mt-2 text-2xl font-semibold tabular", ACCENTS[tone])}>{value}</p>
      {caption ? <p className="mt-1 text-[0.75rem] text-ink-muted">{caption}</p> : null}
    </>
  );

  const className = cn(
    "block rounded-lg border border-line bg-surface px-4 py-3.5 shadow-ambient transition-colors",
    href && "hover:border-brand-border hover:bg-brand-soft/40",
  );

  return href ? (
    <Link href={href} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid-dense-cards", className)}>{children}</div>;
}

/**
 * Horizontal share bar for occupancy-style breakdowns. The segments carry
 * labels in the legend, not colour alone.
 */
export function ShareBar({
  segments,
  total,
}: {
  segments: { label: string; value: number; className: string }[];
  total: number;
}) {
  const safeTotal = total > 0 ? total : 1;
  return (
    <div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-muted">
        {segments.map((segment) =>
          segment.value > 0 ? (
            <span
              key={segment.label}
              className={segment.className}
              style={{ width: `${(segment.value / safeTotal) * 100}%` }}
              title={`${segment.label}: ${segment.value}`}
            />
          ) : null,
        )}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5">
        {segments.map((segment) => (
          <li key={segment.label} className="flex items-center gap-1.5 text-[0.75rem] text-ink-muted">
            <span className={cn("h-2 w-2 rounded-full", segment.className)} />
            {segment.label}
            <span className="font-medium text-ink tabular">{segment.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
