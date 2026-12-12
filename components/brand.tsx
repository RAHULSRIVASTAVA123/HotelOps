import Link from "next/link";

import { cn } from "@/lib/cn";

/**
 * Brand mark: a roof line over two beds. Drawn inline so it inherits the
 * current colour and stays crisp at favicon sizes.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      role="img"
      aria-hidden="true"
      className={cn("h-7 w-7", className)}
    >
      <rect width="32" height="32" rx="8" fill="currentColor" />
      <path
        d="M7 13.2 16 7.5l9 5.7"
        stroke="var(--surface, #fff)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <rect x="8" y="16" width="16" height="3.1" rx="1.55" fill="var(--surface, #fff)" />
      <rect x="8" y="21" width="16" height="3.1" rx="1.55" fill="var(--surface, #fff)" opacity="0.72" />
    </svg>
  );
}

export function Wordmark({
  className,
  markClassName,
}: {
  className?: string;
  markClassName?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark className={cn("text-brand", markClassName)} />
      <span className="text-[0.9375rem] font-semibold tracking-[-0.01em] text-ink">
        Hostel<span className="text-brand-text">Ops</span>
      </span>
    </span>
  );
}

export function BrandLink({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={cn("rounded-md", className)} aria-label="HostelOps home">
      <Wordmark />
    </Link>
  );
}
