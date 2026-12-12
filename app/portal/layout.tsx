import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { BrandLink } from "@/components/brand";
import { SignOutButton } from "@/components/context-switchers";
import { PortalNav } from "@/components/portal-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { getActor } from "@/lib/auth/context";

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();

  if (!actor) redirect("/login");
  if (!actor.membership) redirect("/login");
  if (actor.membership.role !== "resident" && actor.membership.role !== "guardian") {
    redirect("/app");
  }

  const theme = (await cookies()).get("hostelops_theme")?.value;

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4">
          <BrandLink href="/portal" />
          <div className="flex items-center gap-2">
            <ThemeToggle initial={theme === "dark" || theme === "light" ? theme : "system"} />
            <div className="hidden sm:block">
              <SignOutButton />
            </div>
          </div>
        </div>
        <PortalNav />
      </header>

      {actor.org?.isDemo ? (
        <p className="border-b border-warning-border bg-warning-soft px-4 py-1.5 text-center text-[0.75rem] text-warning">
          Demo account — the dues, receipts and notices here are sample data.
        </p>
      ) : null}

      <main id="main" className="mx-auto w-full max-w-4xl flex-1 px-4 py-5">
        <div className="space-y-5">{children}</div>
      </main>

      <footer className="border-t border-line bg-surface px-4 py-4">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 text-[0.75rem] text-ink-subtle">
          <p>
            Questions about a charge? Raise it from{" "}
            <Link href="/portal/complaints" className="text-brand-text hover:underline">
              Complaints
            </Link>{" "}
            so it is on the record.
          </p>
          <div className="sm:hidden">
            <SignOutButton />
          </div>
        </div>
      </footer>
    </div>
  );
}
