"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bed,
  Building2,
  ChevronDown,
  Gauge,
  IndianRupee,
  LifeBuoy,
  LogOut,
  Megaphone,
  Menu,
  Receipt,
  Scale,
  Settings,
  Shield,
  Upload,
  UserRound,
  Users,
  Wallet,
  Wrench,
  X,
} from "lucide-react";

import { Wordmark } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/cn";
import { SECTION_LABELS, type NavEntry } from "@/lib/nav";

const ICONS: Record<string, typeof Gauge> = {
  gauge: Gauge,
  bed: Bed,
  users: Users,
  wrench: Wrench,
  megaphone: Megaphone,
  logout: LogOut,
  receipt: Receipt,
  rupee: IndianRupee,
  wallet: Wallet,
  scale: Scale,
  chart: BarChart3,
  shield: Shield,
  upload: Upload,
  settings: Settings,
  lifebuoy: LifeBuoy,
};

export interface ShellProperty {
  id: string;
  name: string;
  code: string;
  archived: boolean;
}

export interface ShellOrganisation {
  id: string;
  name: string;
}

export interface AppShellProps {
  nav: NavEntry[];
  properties: ShellProperty[];
  activePropertyId: string | null;
  organisations: ShellOrganisation[];
  activeOrgId: string | null;
  roleLabel: string;
  userName: string;
  userEmail: string;
  isDemo: boolean;
  theme: "light" | "dark" | "system";
  children: ReactNode;
  /** Rendered in the top bar: global search, quick actions. */
  topBarSlot?: ReactNode;
  /** Server-action forms for switching context and signing out. */
  propertySwitcher: ReactNode;
  organisationSwitcher: ReactNode;
  signOutControl: ReactNode;
}

export function AppShell({
  nav,
  properties,
  activePropertyId,
  organisations,
  roleLabel,
  userName,
  userEmail,
  isDemo,
  theme,
  children,
  topBarSlot,
  propertySwitcher,
  organisationSwitcher,
  signOutControl,
}: AppShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [shownFor, setShownFor] = useState(pathname);

  // A navigation closes the drawer and the account menu; without this the
  // overlay would stay open on top of the page the person just asked for.
  // Adjusting state during render rather than in an effect avoids a second
  // pass with the menu still open.
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setMobileOpen(false);
    setUserMenuOpen(false);
  }

  const activeProperty = properties.find((property) => property.id === activePropertyId);
  const sections = (["operations", "finance", "administration"] as const).filter((section) =>
    nav.some((entry) => entry.section === section),
  );

  function isActive(entry: NavEntry) {
    if (entry.exact) return pathname === entry.href;
    return pathname === entry.href || pathname.startsWith(`${entry.href}/`);
  }

  const navList = (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main">
      {sections.map((section) => (
        <div key={section}>
          <p className="px-2 pb-1.5 text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-ink-subtle">
            {SECTION_LABELS[section]}
          </p>
          <ul className="space-y-0.5">
            {nav
              .filter((entry) => entry.section === section)
              .map((entry) => {
                const Icon = ICONS[entry.icon] ?? Gauge;
                const active = isActive(entry);
                return (
                  <li key={entry.key}>
                    <Link
                      href={entry.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem] font-medium transition-colors",
                        active
                          ? "bg-brand-soft text-brand-text"
                          : "text-ink-muted hover:bg-surface-muted hover:text-ink",
                      )}
                    >
                      <Icon
                        className={cn("h-4 w-4 shrink-0", active ? "text-brand" : "text-ink-subtle")}
                        aria-hidden="true"
                      />
                      {entry.label}
                    </Link>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </nav>
  );

  const sidebarContent = (
    <>
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
        <Link href="/app" className="rounded-md" aria-label="HostelOps overview">
          <Wordmark />
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1.5 text-ink-subtle hover:bg-surface-muted lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="shrink-0 space-y-2 border-b border-line px-3 py-3">
        {organisations.length > 1 ? organisationSwitcher : null}
        {properties.length > 0 ? propertySwitcher : null}
      </div>

      {navList}

      <div className="shrink-0 border-t border-line px-3 py-3">
        <div className="relative">
          <button
            type="button"
            onClick={() => setUserMenuOpen((open) => !open)}
            aria-expanded={userMenuOpen}
            className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-surface-muted"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[0.6875rem] font-semibold text-brand-text">
              {userName.slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.8125rem] font-medium text-ink">{userName}</span>
              <span className="block truncate text-[0.6875rem] text-ink-subtle">{roleLabel}</span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />
          </button>

          {userMenuOpen ? (
            <div className="absolute bottom-full left-0 z-20 mb-1 w-full rounded-md border border-line bg-surface p-2 shadow-raised">
              <p className="truncate px-1 pb-2 text-[0.6875rem] text-ink-subtle">{userEmail}</p>
              <div className="flex items-center justify-between gap-2 px-1 pb-2">
                <span className="text-[0.75rem] text-ink-muted">Theme</span>
                <ThemeToggle initial={theme} />
              </div>
              <Link
                href="/app/settings/sessions"
                className="flex items-center gap-2 rounded px-1 py-1.5 text-[0.8125rem] text-ink-muted hover:bg-surface-muted hover:text-ink"
              >
                <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
                Your account
              </Link>
              {signOutControl}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );

  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[15rem_1fr]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface lg:flex">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
            className="absolute inset-0 bg-black/45"
          />
          <aside className="absolute inset-y-0 left-0 flex w-[17rem] max-w-[85vw] flex-col border-r border-line bg-surface shadow-overlay">
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface/90 px-3 backdrop-blur sm:px-5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-md p-2 text-ink-muted hover:bg-surface-muted lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-4.5 w-4.5" aria-hidden="true" />
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <Building2 className="hidden h-4 w-4 shrink-0 text-ink-subtle sm:block" aria-hidden="true" />
            <span className="truncate text-[0.8125rem] font-medium text-ink">
              {activeProperty ? activeProperty.name : "No property selected"}
            </span>
            {activeProperty?.archived ? (
              <span className="shrink-0 rounded-full border border-neutral-border bg-neutral-soft px-2 py-0.5 text-[0.625rem] text-ink-muted">
                Archived
              </span>
            ) : null}
          </div>

          <div className="ml-auto flex items-center gap-2">{topBarSlot}</div>
        </header>

        {isDemo ? (
          <p className="border-b border-warning-border bg-warning-soft px-4 py-1.5 text-center text-[0.75rem] text-warning sm:px-6">
            Demo organisation — every resident, invoice and ticket here is sample data.
          </p>
        ) : null}

        <main id="main" className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-6">
          <div className="mx-auto max-w-[80rem] space-y-5">{children}</div>
        </main>
      </div>
    </div>
  );
}
