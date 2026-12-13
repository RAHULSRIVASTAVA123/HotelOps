import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { BrandLink } from "@/components/brand";
import { SignOutButton } from "@/components/context-switchers";
import { ThemeToggle } from "@/components/theme-toggle";
import { getActor } from "@/lib/auth/context";

export default async function PlatformLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();

  if (!actor) redirect("/login");
  if (!actor.user.isPlatformAdmin) {
    redirect(actor.membership ? "/app" : "/login");
  }

  const theme = (await cookies()).get("hostelops_theme")?.value;

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-4">
            <BrandLink href="/platform" />
            <span className="rounded-full border border-brand-border bg-brand-soft px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-brand-text">
              Platform
            </span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle initial={theme === "dark" || theme === "light" ? theme : "system"} />
            <SignOutButton />
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 px-3 pb-1" aria-label="Platform">
          {[
            { href: "/platform", label: "Accounts" },
            { href: "/platform/support", label: "Support queue" },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-md px-3 py-1.5 text-[0.8125rem] font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </header>

      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6">
        <div className="space-y-5">{children}</div>
      </main>

      <footer className="border-t border-line bg-surface px-4 py-4 text-center text-[0.75rem] text-ink-subtle">
        Platform administration shows account metadata. Customer records are reachable only through
        a named, time-limited support grant, which is written to that customer&apos;s own audit trail.
      </footer>
    </div>
  );
}
