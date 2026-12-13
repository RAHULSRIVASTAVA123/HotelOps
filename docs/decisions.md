# Decisions

The choices that shaped the codebase, and what each one cost.

## Money is an integer number of paise

Every amount — rent, deposit, late fee, refund — is stored and calculated as a
whole number of paise. Nothing anywhere is a floating-point rupee.

A column of rupee floats does not add up: thirty residents at ₹8,333.33 is not
what the bank says. Integers make a sum exact and make the rounding policy a
single function (`roundPaise`, half away from zero) instead of an accident.

Cost: every read and write passes through a formatter, and input parsing has to
accept "12,500", "₹12,500" and "12500.50". Both are small and tested.

## Billing arithmetic is pure

Proration, late fees, payment allocation, settlement and notice dates are pure
functions in `lib/domain/billing.ts`. They take numbers and dates and return
numbers; they never see a database.

This is why the invoice run, the resident's statement and the settlement screen
cannot disagree about an amount — there is one implementation — and why that
arithmetic has 32 tests that run in 33 milliseconds.

## Dates are strings, not timestamps

Billing periods, notice periods and proration are whole-day concepts, so they
are ISO date strings (`2026-04-15`) and never `Date` objects. A property's
"today" is computed in the property's timezone.

This removes an entire class of bug: a month boundary that moves because the
server runs in UTC and the property is in India. Timestamps are still used for
things that genuinely are instants — when a payment was received, when a
document was viewed.

## Concurrency lives in the database

The product's awkward cases are all "what if this happens twice": two staff
allocating the same bed, a double-clicked receipt, a billing cycle run again, a
gateway retrying its callback, a scheduler firing twice.

Each is handled by a constraint rather than by application code:

```sql
create unique index allocations_one_live_per_bed
  on allocations (bed_id) where status in ('reserved','active');

create unique index invoices_one_live_per_cycle
  on invoices (resident_id, cycle_key) where status <> 'void';

create unique index payments_idempotency_key
  on payments (org_id, idempotency_key);
```

Application checks still run first, because they produce a better message. The
constraint is what makes the guarantee true, and the service catches the
violation and turns it into the same readable conflict.

The alternative — a lock or a check-then-write — is both slower and wrong under
real concurrency.

## The resident ledger is append-only

A charge, a payment, a deduction and a correction are all entries. Nothing is
updated or deleted; a mistake is corrected by posting a reversing entry.

Most of the disputes the requirements describe are arguments about a number
that changed. An append-only statement means the resident and the office are
reading the same history, and yesterday's statement still reads the same today.

Cost: the current balance is a sum rather than a column, so it is computed. At
the volumes involved that is one indexed aggregate.

## The deposit is a liability, not income

The deposit lives in its own sub-ledger (`is_deposit`). Money held goes up when
a deposit is received and down when it is applied or refunded. Reports show it
separately and never count it as revenue.

This is the single most common way accommodation software misleads an owner
about how the month went.

## Services take an explicit context

Every service takes `{ db, actor, now }`: who is acting, in which organisation,
over which properties, and what time it is. Nothing in `lib/services` reads a
cookie, a header or the system clock.

That is why the same `runBillingCycle` runs from a screen, the scheduled job,
the seed script and a test — and why the seed can create a resident "as of" the
day they actually moved in without weakening the rule that forbids backdating.

## Authorisation is denied by default and checked in the service

Fifteen roles hold an explicit permission list. Every service call names the
permission it needs, then checks property scope, then record ownership. Screens
hide what a role cannot do, but hiding is not the control — the service is.

This is why the PDF route, the CSV export and the document download each go
through the same service a screen does, rather than querying the database.

## One database dialect, two drivers

Postgres everywhere. Locally and in tests an embedded Postgres runs in-process
(`@electric-sql/pglite`); in production the same SQL runs against a managed
Postgres. `createDatabaseHandle` picks the driver from `DATABASE_URL`.

Two benefits that mattered: setup is `npm install && npm run dev` with no
database to install, and the tests exercise real constraints, real transactions
and real partial indexes rather than a mock or a different engine with different
semantics.

Cost: an extra dependency and a thin driver abstraction.

## Migrations are plain SQL

Numbered `.sql` files applied in order and recorded in `schema_migrations`.
Drizzle describes the schema for queries and types; it does not generate the
DDL.

The schema's interesting parts are the partial unique indexes and CHECK
constraints, which is exactly what a generator makes awkward. Hand-written SQL
also means the migration is reviewable by anyone who reads SQL.

Cost: the schema is written twice, in TypeScript and in SQL. Drift fails loudly
and immediately — the queries stop compiling or the tests stop passing.

## Sessions in the database, not stateless tokens

The cookie carries a random token; the database stores its hash. A session row
can be revoked, and the next request fails.

The requirements ask that revoking a staff member's access ends their open
sessions. A stateless token cannot do that without a revocation list, which is
the database table again, with more moving parts.

## Server actions, with form state that survives a failure

Mutations are server actions returning a `FormState` that carries the message,
the field errors and the values submitted. A failed form re-renders with the
person's typing intact.

Re-typing a long form because one field was wrong is the single most irritating
thing an operations tool can do.

## Rules rather than predictions

Reminders, overdue flags, response targets and renewal alerts are rules with
thresholds a person can read and change. Nothing is inferred or scored.

The requirements make the same point: these workflows do not need a model, and a
warden cannot act on a number they cannot explain to a resident.
