import Link from "next/link";

import { cn } from "@/lib/cn";

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  basePath: string;
  /** Current query parameters, reapplied to the page links. */
  params?: Record<string, string | undefined>;
}

function buildHref(basePath: string, params: Record<string, string | undefined>, page: number) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value && key !== "page") search.set(key, value);
  }
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function Pagination({ page, pageSize, total, basePath, params = {} }: PaginationProps) {
  const pages = Math.max(Math.ceil(total / pageSize), 1);
  if (total === 0) return null;

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const linkClass =
    "rounded-md border border-line px-2.5 py-1.5 text-[0.8125rem] font-medium text-ink hover:bg-surface-muted";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
      <p className="text-[0.75rem] text-ink-muted tabular">
        Showing {from}–{to} of {total}
      </p>
      <div className="flex items-center gap-2">
        {page > 1 ? (
          <Link href={buildHref(basePath, params, page - 1)} className={linkClass} rel="prev">
            Previous
          </Link>
        ) : (
          <span className={cn(linkClass, "opacity-50")} aria-disabled="true">
            Previous
          </span>
        )}
        <span className="text-[0.75rem] text-ink-muted tabular">
          Page {page} of {pages}
        </span>
        {page < pages ? (
          <Link href={buildHref(basePath, params, page + 1)} className={linkClass} rel="next">
            Next
          </Link>
        ) : (
          <span className={cn(linkClass, "opacity-50")} aria-disabled="true">
            Next
          </span>
        )}
      </div>
    </div>
  );
}
