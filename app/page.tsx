import Link from "next/link";
import {
  ArrowRight,
  BedDouble,
  Building2,
  Check,
  ClipboardList,
  FileText,
  IndianRupee,
  LockKeyhole,
  Megaphone,
  ReceiptText,
  ShieldCheck,
  Users,
  Wrench,
} from "lucide-react";

import { BrandLink } from "@/components/brand";
import { ButtonLink } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { getDb } from "@/lib/db";
import { formatPaise } from "@/lib/domain/money";
import { featureLabel, listPlans } from "@/lib/services/plans";

export const metadata = {
  title: "HostelOps — one record for beds, dues and daily operations",
};

const CAPABILITIES = [
  {
    icon: BedDouble,
    title: "Occupancy you can trust",
    body: "Rooms, beds and bed states in one board. Sellable vacancy excludes beds under cleaning or repair, and two staff members cannot allocate the same bed.",
  },
  {
    icon: ReceiptText,
    title: "Billing that reruns safely",
    body: "Monthly, quarterly, semester and annual cycles with proration, discounts and late fees. Running a cycle twice does not create a second invoice.",
  },
  {
    icon: IndianRupee,
    title: "Payments and a readable ledger",
    body: "Record cash, UPI and bank transfers, or collect online. Every charge, receipt, deduction and adjustment is visible to the resident as well as the office.",
  },
  {
    icon: Wrench,
    title: "Complaints with an owner",
    body: "Residents raise an issue, staff get it assigned with a response target, and the resolution stays on the record if it is reopened.",
  },
  {
    icon: Users,
    title: "Staff access by role",
    body: "Ten roles, property-level scope and a deny-by-default permission check on the server. Maintenance staff see their jobs, not rent or identity documents.",
  },
  {
    icon: ClipboardList,
    title: "Checkout without arguments",
    body: "Notice, inspection, itemised deductions, approval and refund — each step timestamped, with the original notice preserved.",
  },
];

const WORKFLOWS = [
  {
    role: "Owner",
    detail: "Portfolio occupancy, collections against dues, costs and plan limits.",
  },
  {
    role: "Hostel administrator",
    detail: "Arrivals and departures for the day, allocation board, resident records, tasks.",
  },
  { role: "Accountant", detail: "Billing runs, receipts, reconciliation, settlements, exports." },
  { role: "Warden", detail: "Today's roster, transfers, complaints and announcements." },
  { role: "Maintenance", detail: "Only the jobs assigned to them, with a due time." },
  { role: "Resident", detail: "Own room, dues, receipts, documents, complaints and notices." },
];

export default async function LandingPage() {
  const db = await getDb();
  const plans = await listPlans(db);

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <BrandLink />
          <nav className="hidden items-center gap-6 text-[0.8125rem] text-ink-muted md:flex">
            <a href="#capabilities" className="hover:text-ink">
              What it does
            </a>
            <a href="#roles" className="hover:text-ink">
              For each role
            </a>
            <a href="#pricing" className="hover:text-ink">
              Pricing
            </a>
            <a href="#privacy" className="hover:text-ink">
              Data and privacy
            </a>
          </nav>
          <div className="flex items-center gap-2">
            <div className="hidden sm:block">
              <ThemeToggle />
            </div>
            <ButtonLink href="/login" variant="ghost" size="sm">
              Sign in
            </ButtonLink>
            <ButtonLink href="/signup" variant="primary" size="sm">
              Start free
            </ButtonLink>
          </div>
        </div>
      </header>

      <main id="main">
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 pb-14 pt-12 sm:px-6 sm:pb-20 sm:pt-16">
          <div className="grid items-start gap-10 lg:grid-cols-[1.05fr_0.95fr]">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-brand-border bg-brand-soft px-3 py-1 text-[0.75rem] font-medium text-brand-text">
                <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                PGs, private hostels and campus accommodation
              </p>
              <h1 className="mt-5 text-3xl font-semibold leading-[1.15] tracking-[-0.02em] text-ink sm:text-[2.6rem]">
                One record for your beds, your dues and your day.
              </h1>
              <p className="mt-4 max-w-xl text-[0.9375rem] leading-relaxed text-ink-muted">
                Registers, spreadsheets and chat groups disagree with each other. HostelOps keeps
                occupancy, billing, complaints and resident documents in one place — with a ledger
                the resident can read, and an audit trail you can show.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <ButtonLink href="/signup" variant="primary" size="lg">
                  Create an account
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </ButtonLink>
                <ButtonLink href="/login?demo=1" variant="secondary" size="lg">
                  Open the demo property
                </ButtonLink>
              </div>
              <p className="mt-3 text-[0.8125rem] text-ink-subtle">
                The demo is seeded with sample residents, invoices and tickets, and is clearly
                marked as sample data throughout.
              </p>
            </div>

            {/* Static preview of the command centre, not a screenshot */}
            <div className="rounded-xl border border-line bg-surface p-4 shadow-raised">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-ink-subtle">
                    Today · Shanti Residency
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-ink">Command centre</p>
                </div>
                <span className="rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[0.6875rem] font-medium text-success">
                  86% occupied
                </span>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-2.5">
                {[
                  { label: "Sellable beds", value: "7", tone: "text-success" },
                  { label: "Arrivals today", value: "3", tone: "text-brand-text" },
                  { label: "Overdue dues", value: "₹42,500", tone: "text-danger" },
                  { label: "Open complaints", value: "5", tone: "text-warning" },
                ].map((item) => (
                  <div key={item.label} className="rounded-lg border border-line bg-surface-subtle px-3 py-2.5">
                    <dt className="text-[0.6875rem] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
                      {item.label}
                    </dt>
                    <dd className={`mt-1 text-lg font-semibold tabular ${item.tone}`}>{item.value}</dd>
                  </div>
                ))}
              </dl>

              <div className="mt-4 space-y-2">
                {[
                  { label: "Occupied", width: "72%", className: "bg-brand" },
                  { label: "Vacant and sellable", width: "14%", className: "bg-success" },
                  { label: "Reserved", width: "8%", className: "bg-warning" },
                  { label: "Cleaning or repair", width: "6%", className: "bg-info" },
                ].map((row) => (
                  <div key={row.label} className="flex items-center gap-3">
                    <span className="w-40 shrink-0 text-[0.75rem] text-ink-muted">{row.label}</span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                      <span className={`block h-full rounded-full ${row.className}`} style={{ width: row.width }} />
                    </span>
                  </div>
                ))}
              </div>

              <p className="mt-4 border-t border-line pt-3 text-[0.75rem] text-ink-subtle">
                Every count on the dashboard links to the list it came from, so a number can always
                be checked against the records.
              </p>
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section id="capabilities" className="border-y border-line bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
            <h2 className="text-xl font-semibold text-ink sm:text-2xl">
              Built around the work, not around a feature list
            </h2>
            <p className="mt-2 max-w-2xl text-[0.9375rem] text-ink-muted">
              The first release covers the operations a commercial property runs every month. Each
              one is a complete workflow, with the awkward cases handled.
            </p>

            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {CAPABILITIES.map((item) => (
                <article key={item.title} className="rounded-lg border border-line bg-surface-subtle p-4">
                  <span className="flex h-9 w-9 items-center justify-center rounded-md bg-brand-soft text-brand-text">
                    <item.icon className="h-4.5 w-4.5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-3 text-sm font-semibold text-ink">{item.title}</h3>
                  <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-ink-muted">{item.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Roles */}
        <section id="roles" className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
          <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr]">
            <div>
              <h2 className="text-xl font-semibold text-ink sm:text-2xl">
                Everyone sees their own work
              </h2>
              <p className="mt-2 text-[0.9375rem] text-ink-muted">
                Access is denied by default and granted per role and per property. The same
                permission check runs on the server for a screen, an export and an API route, so a
                hidden button is not the only thing standing between a staff member and a record.
              </p>
              <ul className="mt-5 space-y-2.5 text-[0.8125rem] text-ink-muted">
                {[
                  "No shared logins — staff are invited individually and can be revoked instantly.",
                  "Refunds and ledger corrections need their own permission, separate from recording a payment.",
                  "Every important change is written to an audit trail with the actor, time and reason.",
                ].map((line) => (
                  <li key={line} className="flex gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-line bg-surface">
              {WORKFLOWS.map((item) => (
                <li key={item.role} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3">
                  <span className="w-44 shrink-0 text-sm font-medium text-ink">{item.role}</span>
                  <span className="text-[0.8125rem] text-ink-muted">{item.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="border-y border-line bg-surface">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold text-ink sm:text-2xl">Plans by capacity</h2>
                <p className="mt-2 max-w-2xl text-[0.9375rem] text-ink-muted">
                  Residents and guardians never pay. Security, data export and resident records are
                  never behind a plan — only capacity and the advanced finance surface are.
                </p>
              </div>
              <p className="text-[0.75rem] text-ink-subtle">
                Prices exclude applicable taxes and payment provider charges.
              </p>
            </div>

            <div className="mt-8 grid gap-4 md:grid-cols-3 xl:grid-cols-5">
              {plans.map((plan) => (
                <article
                  key={plan.code}
                  className={`flex flex-col rounded-lg border bg-surface-subtle p-4 ${
                    plan.code === "professional"
                      ? "border-brand-border ring-1 ring-brand-border"
                      : "border-line"
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">{plan.name}</h3>
                    {plan.code === "professional" ? (
                      <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide text-brand-text">
                        Common
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2 text-2xl font-semibold text-ink tabular">
                    {plan.isQuoteOnly ? "On request" : formatPaise(plan.pricePaise)}
                    {plan.isQuoteOnly ? null : (
                      <span className="text-[0.75rem] font-normal text-ink-muted"> /month</span>
                    )}
                  </p>
                  <p className="mt-1.5 text-[0.8125rem] text-ink-muted">{plan.blurb}</p>
                  <p className="mt-3 text-[0.75rem] font-medium text-ink">
                    {plan.isQuoteOnly
                      ? "Per bed or active resident"
                      : `${plan.bedQuota} beds · ${plan.propertyQuota} ${
                          plan.propertyQuota === 1 ? "property" : "properties"
                        }`}
                  </p>
                  <ul className="mt-3 space-y-1.5 text-[0.75rem] text-ink-muted">
                    {plan.features.slice(0, 6).map((feature) => (
                      <li key={feature} className="flex gap-2">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                        {featureLabel(feature)}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Privacy */}
        <section id="privacy" className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-16">
          <h2 className="text-xl font-semibold text-ink sm:text-2xl">Data and privacy</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            {[
              {
                icon: LockKeyhole,
                title: "Collected only where needed",
                body: "Identity documents are optional, private to authorised roles, and never required without a lawful basis. No biometrics, no location tracking.",
              },
              {
                icon: ShieldCheck,
                title: "Checks on the server",
                body: "Role, property and record-level authorisation is enforced where the data is read, including in exports and PDFs.",
              },
              {
                icon: FileText,
                title: "Your records stay yours",
                body: "Scoped CSV and PDF export at any time. If a subscription lapses, the account becomes read-only — records are never held back.",
              },
            ].map((item) => (
              <article key={item.title} className="rounded-lg border border-line bg-surface p-4">
                <span className="flex h-9 w-9 items-center justify-center rounded-md bg-surface-muted text-ink-muted">
                  <item.icon className="h-4.5 w-4.5" aria-hidden="true" />
                </span>
                <h3 className="mt-3 text-sm font-semibold text-ink">{item.title}</h3>
                <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-ink-muted">{item.body}</p>
              </article>
            ))}
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-surface-subtle px-5 py-4">
            <div className="flex items-start gap-3">
              <Megaphone className="mt-0.5 h-4.5 w-4.5 shrink-0 text-brand-text" aria-hidden="true" />
              <p className="max-w-xl text-[0.8125rem] text-ink-muted">
                Have a register or spreadsheet already? Import residents and opening balances with a
                dry run first: invalid rows are isolated, and nothing is written until the totals match.
              </p>
            </div>
            <ButtonLink href="/signup" variant="primary">
              Start free
            </ButtonLink>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-6 sm:px-6">
          <div>
            <BrandLink />
            <p className="mt-2 max-w-md text-[0.75rem] text-ink-subtle">
              A product build for an accommodation operations platform. Figures shown in the demo
              are sample data, not a real property.
            </p>
          </div>
          <nav className="flex flex-wrap gap-x-5 gap-y-2 text-[0.8125rem] text-ink-muted">
            <Link href="/login" className="hover:text-ink">
              Sign in
            </Link>
            <Link href="/signup" className="hover:text-ink">
              Create account
            </Link>
            <a href="#pricing" className="hover:text-ink">
              Pricing
            </a>
            <a href="#privacy" className="hover:text-ink">
              Privacy
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
