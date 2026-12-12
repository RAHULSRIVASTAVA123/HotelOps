"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/cn";

const ITEMS = [
  { href: "/portal", label: "Home", exact: true },
  { href: "/portal/payments", label: "Payments" },
  { href: "/portal/complaints", label: "Complaints" },
  { href: "/portal/notices", label: "Notices" },
  { href: "/portal/documents", label: "Documents" },
];

export function PortalNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Resident portal"
      className="mx-auto flex max-w-4xl gap-1 overflow-x-auto px-2 pb-1"
    >
      {ITEMS.map((item) => {
        const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "whitespace-nowrap rounded-md px-3 py-1.5 text-[0.8125rem] font-medium transition-colors",
              active
                ? "bg-brand-soft text-brand-text"
                : "text-ink-muted hover:bg-surface-muted hover:text-ink",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
