# How the work was phased

The requirements document lists 41 capabilities. Trying to touch all of them
would have produced 41 screens that half work. The alternative — and what this
repository does — is to take the phase the document itself calls the commercial
MVP (FR-01 to FR-17) and finish it: schema, rules, interface, tests, exports,
documents.

Each phase below ended with a working application, a clean typecheck and a
commit. Nothing was left half-wired between phases.

## Phase 0 — Foundations

*Commit: "Set up project foundation"*

Read the requirements, then settled the decisions that are expensive to change:
the data model, how money is represented, how authorisation works, and how the
database would run both locally and in production.

Delivered: 30-table schema with CHECK constraints and the partial unique
indexes that carry the concurrency rules; a plain-SQL migration runner; the
dual Postgres driver (embedded locally, managed in production); the role and
permission catalogue; password hashing and server-side sessions; the audit
trail; the design tokens and component set; the landing page, reading its plan
table from the database.

The decision that paid off most: making every amount an integer number of paise
and putting all billing arithmetic in pure functions, before writing a single
screen.

## Phase 1 — The service layer

*Commit: "Add the domain and service layer"*

All of the business rules, with no interface at all. Writing them first meant
the hard parts — proration across a transfer, deposit recognition, settlement,
idempotent retries — were solved while they were still easy to reason about.

Delivered: organisation and property setup, rooms and beds, allocation and
transfer, resident onboarding and documents, spreadsheet import, billing cycles,
payments and the ledger, checkout settlement, maintenance, announcements,
expenses, reporting, subscriptions and support.

Every service takes an explicit context — who is acting, in which organisation,
over which properties, with which clock — rather than reaching for a request.
That is why the same code runs from a screen, from the scheduled job, from the
seed script and from a test.

## Phase 2 — The management application

*Commit: "Add the management shell, occupancy board and resident records"*

Delivered: the permission-driven sidebar, the command centre, the occupancy
board, the resident list and the resident file — statement, invoices, receipts,
documents, stay history and timeline.

The demo seed was written in this phase, and deliberately builds its data
through the service layer rather than inserting rows. It found three real bugs
within an hour: a role that could not do something it should, a scope check
that was too wide, and a backdating rule that the seed itself had to respect.

## Phase 3 — Finance, operations and administration

*Commit: "Add finance, maintenance, checkout and administration screens"*

Delivered: invoices with billing runs and late fees, payments with reversal,
expenses, reconciliation grouped by what needs a decision, the checkout
workflow, maintenance, announcements with a delivery log, staff access,
spreadsheet import, settings, reports and search.

## Phase 4 — The resident's own view

*Commit: "Add the resident portal, document and PDF routes, and CSV exports"*

Delivered: the resident portal, the sandbox online payment with its signed
callback, invoice and receipt PDFs, authorised document downloads and scoped
CSV exports.

The portal is where the product's position is clearest: the resident sees the
same ledger the office sees. That constraint — one statement, not two views of
it — is why the ledger is append-only.

## Phase 5 — Tests

*Commit: "Add the test suite"*

167 tests: the billing arithmetic exhaustively, then the service layer against a
real embedded Postgres so the constraints are exercised rather than mocked. The
acceptance criteria written into the requirements are asserted directly.

Writing the checkout tests turned up a genuine defect: constraint names sit on
the driver error's cause, so the wrapped error never matched and a duplicate
notice surfaced as a raw database failure instead of a readable conflict.

## Phase 6 — Platform, scheduling and documentation

*Commit: "Add platform administration and the daily scheduled job"*

Delivered: the platform console, time-limited support access grants, the daily
job, deployment configuration and this documentation.

## What a next phase would take on

In order of value, judged against what the requirements say operators complain
about:

1. Attendance, leave and gate passes (FR-18 to FR-20) — the institutional
   module, and the reason a college would choose this over a PG tool.
2. The guardian portal (FR-22), which only makes sense once leave exists.
3. Utilities and metered charges (FR-24), which the invoice model already
   supports as line items.
4. Offline capture for wardens and the gate desk (FR-33), the hardest of the
   four and worth doing only once the workflows above are settled.
