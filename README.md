# HostelOps

Operations software for hostels, PGs and campus accommodation: beds, residents,
billing, maintenance and the resident's own view of their money — in one record
rather than a register, three spreadsheets and a WhatsApp group.

Built against a product requirements document for an India-first accommodation
platform. The requirements list 41 capabilities across four phases; this
repository implements **the whole of Phase 1 (FR-01 to FR-17), the commercial
MVP**, end to end: database, business rules, interface and tests. Section
[Requirements covered](#requirements-covered) maps each one to where it lives.

- **Live demo:** https://hostelops-kappa.vercel.app
- **Demo sign-in:** every demo account uses the password `demo-access-2026`.
  The sign-in page lists them; each role sees a different application.

| Role | Email | What it shows |
|---|---|---|
| Owner | `owner@demo.hostelops.app` | Both properties, finance, staff, plan, audit trail |
| Administrator | `admin@demo.hostelops.app` | One property: arrivals, allocation, residents, complaints |
| Accountant | `accounts@demo.hostelops.app` | Billing runs, receipts, reconciliation, settlements |
| Warden | `warden@demo.hostelops.app` | Roster, transfers, complaints — and no finance at all |
| Maintenance | `maintenance@demo.hostelops.app` | Only the jobs assigned to them |
| Resident | `resident@demo.hostelops.app` | The resident portal: dues, statement, complaints |
| Platform | `platform@demo.hostelops.app` | Accounts, plans, support queue, access grants |

Signing in as the warden and then as the maintenance worker is the quickest way
to see that the permission model is real rather than cosmetic.

---

## Running it locally

```bash
npm install
npm run db:seed    # builds the demo organisation
npm run dev        # http://localhost:3000
```

There is no database to install. With `DATABASE_URL` unset the app runs an
embedded Postgres whose data lives in `.data/pg`, and migrations are applied on
first use. Point `DATABASE_URL` at a managed Postgres and the same code runs
against it unchanged.

```bash
npm test           # 188 unit and service tests
npm run test:e2e   # Playwright browser flows (Chromium)
npm run typecheck
npm run lint
npm run check      # all three
```

The GitHub Actions workflow runs the checks and browser suite on every push
and pull request.

---

## What it does

**Occupancy.** Properties, rooms and beds, with each bed carrying its own state.
Only a vacant bed is sellable; beds under cleaning, repair or a block are
counted separately so the vacancy figure on the dashboard is one you could act
on. Allocation, reservation holds with an expiry, and transfer between beds.

**Residents.** Onboarding that can be interrupted and resumed, duplicate
detection on phone and email, identity documents private to authorised staff
with every view recorded, verification outcomes that can be retried, check-in
that starts billing, and a portal invitation.

**Money.** Monthly, quarterly, semester and annual cycles; proration from the
allocation history, so a mid-month move-in or transfer bills exactly the days
held; the deposit charged once and tracked as a liability rather than income;
late fees; payments taken at the desk or online; a resident statement that is
append-only, where a correction is a new entry and not an edit. Checkout
settlements keep their approved figures stable, take authorised deductions
from the deposit liability, and show any remaining advance credit as a
separate refundable amount.

**Operations.** Maintenance tickets with a response target by priority, a
resolution note the resident can see, and a reopen that keeps the history.
Announcements and dues reminders with a delivery record. Notice, inspection,
itemised deductions, approval and refund, with the original notice preserved.

**Administration.** Staff invited individually with a role and property scope,
revocation that ends their open sessions, an audit trail of who changed what and
why, spreadsheet import with a dry run, plans and quotas, support cases, and
scoped CSV and PDF export.

---

## How it is built

| Layer | Choice | Why |
|---|---|---|
| Framework | Next.js 16, App Router, React 19 | Server components for data-heavy screens; server actions for mutations |
| Language | TypeScript, strict | — |
| Database | Postgres via Drizzle | Embedded Postgres locally, managed Postgres in production, one dialect |
| Styling | Tailwind CSS v4 with design tokens | Light and dark from one set of semantic colours |
| Auth | scrypt from the Node standard library, server-side sessions | No native build step; revocation takes effect immediately |
| Tests | Vitest against a real embedded Postgres | Constraints are exercised, not mocked |
| PDFs | pdf-lib with the standard fonts | Nothing to install, nothing fetched at runtime |

The shape is deliberate and holds throughout:

```
app/          screens and API routes — no business rules
lib/actions/  server actions: read the form, call a service, revalidate
lib/services/ business rules; every call names the permission it needs
lib/domain/   pure arithmetic: money, dates, billing, settlement
lib/db/       schema and the two drivers
migrations/   plain SQL, applied in order and recorded
```

A screen never writes to the database directly. A service never reads a cookie.
The arithmetic never touches either, which is why it can be tested exhaustively
in milliseconds.

### Correctness under retry and concurrency

Operational software gets double-clicked, retried and run twice by a scheduler.
Rather than guard each case in application code, the database enforces it:

| Rule | Mechanism |
|---|---|
| One live allocation per bed | Partial unique index on `(bed_id) where status in ('reserved','active')` |
| One bed per resident | Partial unique index on `(resident_id)` |
| One invoice per resident per cycle | Partial unique index on `(resident_id, cycle_key) where status <> 'void'` |
| One payment per submission | Unique `(org_id, idempotency_key)`; the gateway's id is unique too |
| One reminder per event | Unique `(org_id, dedupe_key)` with the date in the key |
| One refund per settlement | Unique `(checkout_id)` |
| One checkout in progress | Partial unique index on `(resident_id)` |

Two staff members allocating the same bed at the same instant produce exactly
one winner and one readable message; this is covered by a test that races the
calls, and by a second that writes straight to the table to prove the
constraint rather than the service check.

### Authorisation

Deny by default. Fifteen roles hold an explicit list of permissions; every
service call names the permission it needs, then checks property scope, then
record ownership. The same check runs for a screen, an export and a PDF route,
so a hidden button is never the only thing in the way. A maintenance worker
cannot read a rent figure or an identity document even by URL, and the tests
assert it.

### Money

Every amount is an integer number of paise. Nothing is a floating-point rupee,
so a column of figures adds up exactly. The deposit lives in its own sub-ledger:
it is a liability, it is never reported as income, and at checkout it is applied
to dues and authorised deductions with only the balance refunded.

---

## Requirements covered

| # | Requirement | Where |
|---|---|---|
| FR-01 | Organisation and multi-property setup | `lib/services/properties.ts`, `/app/settings/properties` |
| FR-02 | Room and bed inventory | `lib/services/inventory.ts`, `/app/rooms` |
| FR-03 | Bed allocation and transfer | `lib/services/allocations.ts` |
| FR-04 | Resident onboarding and documents | `lib/services/residents.ts`, `/app/residents/[id]` |
| FR-05 | Bulk migration and opening balances | `lib/services/imports.ts`, `/app/import` |
| FR-06 | Check-in and resident history | `checkInResident`, stay timeline |
| FR-07 | Recurring billing and invoices | `lib/services/billing.ts`, `lib/domain/billing.ts` |
| FR-08 | Payments and receipts | `lib/services/payments.ts`, `/api/webhooks/payments` |
| FR-09 | Reconciliation and resident ledger | `lib/services/ledger.ts`, `/app/finance/reconciliation` |
| FR-10 | Notice, checkout and deposit settlement | `lib/services/checkouts.ts`, `/app/checkouts` |
| FR-11 | Expenses and finance reports | `lib/services/expenses.ts`, `/app/reports` |
| FR-12 | Maintenance and complaints | `lib/services/tickets.ts`, `/app/maintenance` |
| FR-13 | Announcements and reminders | `lib/services/notifications.ts`, `/app/announcements` |
| FR-14 | Staff and task access | `lib/services/accounts.ts`, `/app/staff` |
| FR-15 | Resident portal and documents | `/portal` |
| FR-16 | Operational dashboard and reporting | `lib/services/reports.ts`, `/app`, `/api/exports` |
| FR-17 | Platform subscriptions and support | `lib/services/subscriptions.ts`, `/platform` |

Phase 2 and beyond — attendance, leave and gate passes, visitors, mess, guardian
portal, health records, offline capture — are not built. They are listed in
`docs/scope.md` with the reasoning.

## What is deliberately not real

Three things are modelled rather than connected, and the interface says so where
it matters:

- **The payment gateway is a sandbox.** What is modelled is the part that
  affects correctness: the provider confirms a payment with a signed
  server-to-server callback, the browser never decides the outcome, and the
  callback can arrive twice. The portal lets you send the duplicate on purpose
  and watch one receipt come out.
- **Email and WhatsApp have no provider.** Messages are queued and given a
  delivery status; a missing address is recorded as a failure, which is what the
  delivery log is for. In-app notices are delivered for real.
- **Uploaded documents are stored in the database**, size-capped, rather than in
  object storage. Right for a review build; object storage is the production
  answer.

---

## Deploying

The app runs anywhere Next.js runs. On Vercel:

1. Create a Postgres database (Neon, Supabase or Vercel Postgres) and copy its
   connection string.
2. Set `DATABASE_URL`, `PAYMENT_WEBHOOK_SECRET` and `CRON_SECRET` in the project
   settings. `.env.example` lists them.
3. Deploy. The build command runs the migrations before building, so the schema
   is in place on first boot.
4. To create the demo organisation on the deployment, run `npm run db:seed` with
   `DATABASE_URL` pointed at the same database.

`vercel.json` schedules the daily job (`/api/cron/daily`) at 01:30. It releases
expired holds, applies late fees, queues dues reminders and dispatches the
queue — all of it safe to run twice.

## Documentation

- `docs/plan.md` — how the work was phased, and what each phase delivered
- `docs/decisions.md` — the choices that shaped the codebase, and the trade-offs
- `docs/testing.md` — what is tested, what is not, and the edge cases covered
- `docs/scope.md` — what was built, what was left, and why
