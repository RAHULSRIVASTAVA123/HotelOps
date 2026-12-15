# Submission email

**To:** hr.jahanavi@trainxtech.com
**Subject:** Re: Technical Assessment – Backend Engineer Role

---

Dear Jahanavi,

Thank you for the assessment. Please find my submission below.

**Live product:** https://hostelops-kappa.vercel.app
**Repository:** https://github.com/RAHULSRIVASTAVA123/HotelOps
**Documentation:** https://github.com/RAHULSRIVASTAVA123/HotelOps/tree/main/docs

**Signing in**

The demo accounts are listed on the sign-in page; one click fills the form.
Every one of them uses the password `demo-access-2026`.

| Role | Email | What it shows |
|---|---|---|
| Owner | owner@demo.hostelops.app | Both properties, finance, staff, plan, audit trail |
| Administrator | admin@demo.hostelops.app | One property: arrivals, allocation, residents, complaints |
| Accountant | accounts@demo.hostelops.app | Billing runs, receipts, reconciliation, settlements |
| Warden | warden@demo.hostelops.app | Roster, transfers, complaints — and no finance at all |
| Maintenance | maintenance@demo.hostelops.app | Only the jobs assigned to them |
| Resident | resident@demo.hostelops.app | The resident portal: dues, statement, complaints |
| Platform | platform@demo.hostelops.app | Accounts, plans, support queue, access grants |

Signing in as the warden and then as the maintenance worker is the quickest way
to see that the permission model is enforced on the server rather than hidden
in the interface.

**What I built**

The requirements document lists 41 capabilities across four phases. Rather than
touch all of them shallowly, I implemented the whole of Phase 1 — the
commercial MVP, FR-01 to FR-17 — end to end: database, business rules,
interface, documents, exports and tests. The README maps each requirement to
where it lives, and `docs/scope.md` sets out what I left for a later phase and
why.

A few things worth a look:

- **Occupancy** distinguishes sellable vacancy from beds under cleaning or
  repair, so the dashboard figure is one an operator could act on.
- **Billing** prorates from the allocation history: a mid-month transfer bills
  each room for the days actually held, and the two halves add to exactly one
  month.
- **The resident ledger is append-only.** A correction is a new entry, so the
  statement a resident saw yesterday still reads the same today.
- **The deposit is a liability, not income** — applied to dues and authorised
  deductions at checkout, with only the balance refunded.
- **Retries and concurrency are handled by database constraints**, not hopeful
  application code: one live allocation per bed, one invoice per cycle, one
  payment per submission, one reminder per event, one refund per settlement.
  Two staff allocating the same bed produce exactly one winner.

**How I worked**

Six phases, each ending with a working application and a commit: foundations
and schema; the service layer; the management application; finance and
operations; the resident portal; then tests, platform administration and
documentation. `docs/plan.md` describes each phase and `docs/decisions.md` the
choices behind them, including the trade-offs I accepted.

**Testing**

188 unit and service tests (`npm test`), run against a real embedded Postgres,
plus eight Playwright browser flows (`npm run test:e2e`). The tests cover
concurrent allocation, a rerun billing cycle, a duplicate gateway callback,
checkout settlement, import retries, role-by-route access, browser sign-in,
allocation, payments, the resident portal, export totals and responsive
layouts. `docs/testing.md` lists the edge cases covered and is explicit about
what is not covered, including load testing.

**What is simulated, and said so in the product**

No payment gateway, mail or WhatsApp account exists for a review build, so
three things are modelled rather than connected, and the interface says which:
the payment provider (a sandbox that still confirms by signed server-to-server
callback, and can send it twice so you can watch one receipt come out of two),
email and WhatsApp delivery (queued with a real delivery log), and document
storage (in the database, size-capped, rather than object storage).

Running it locally is `npm install && npm run db:seed && npm run dev` — there
is no database to install, as it runs an embedded Postgres unless
`DATABASE_URL` is set.

I would be glad to walk through any part of it.

Best regards,
Rahul
