"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

export interface TabItem {
  href: string;
  label: string;
  badge?: ReactNode;
}

/** Link-based tabs: each tab is a real URL, so it can be shared and bookmarked. */
export function Tabs({ items, className }: { items: TabItem[]; className?: string }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const current = search ? `${pathname}?${search}` : pathname;

  return (
    <nav className={cn("flex gap-1 overflow-x-auto border-b border-line", className)} aria-label="Sections">
      {items.map((item) => {
        const active = current === item.href || (item.href !== pathname && current.startsWith(`${item.href}?`));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-[0.8125rem] font-medium transition-colors",
              active
                ? "border-brand text-brand-text"
                : "border-transparent text-ink-muted hover:border-line-strong hover:text-ink",
            )}
          >
            {item.label}
            {item.badge !== undefined && item.badge !== null ? (
              <span className="rounded-full bg-surface-muted px-1.5 text-[0.6875rem] text-ink-muted tabular">
                {item.badge}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/** Filter chips that write a query parameter. */
export function FilterChips({
  param,
  options,
  basePath,
  activeValue,
}: {
  param: string;
  options: { value: string; label: string; count?: number }[];
  basePath: string;
  activeValue?: string;
}) {
  const searchParams = useSearchParams();

  function hrefFor(value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (value) next.set(param, value);
    else next.delete(param);
    next.delete("page");
    const query = next.toString();
    return query ? `${basePath}?${query}` : basePath;
  }

  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filters">
      {options.map((option) => {
        const active = (activeValue ?? "") === option.value;
        return (
          <Link
            key={option.value || "all"}
            href={hrefFor(option.value)}
            aria-pressed={active}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.75rem] font-medium transition-colors",
              active
                ? "border-brand-border bg-brand-soft text-brand-text"
                : "border-line bg-surface text-ink-muted hover:border-line-strong hover:text-ink",
            )}
          >
            {option.label}
            {option.count !== undefined ? (
              <span className="tabular text-ink-subtle">{option.count}</span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
