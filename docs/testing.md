# Testing

```bash
npm test          # 188 unit and service tests
npm run test:e2e  # Chromium browser flows
npm run check     # typecheck, lint and tests
```

Two layers, for two different reasons.

**Pure functions, exhaustively.** The billing arithmetic has no dependencies, so
it is tested against the awkward calendar rather than the easy one: leap years,
31-day months, anchors that are not the 1st, transfers that split a month.
32 tests in 33 milliseconds, which means they are run constantly.

**Services, against a real database.** Every service test starts an embedded
Postgres, applies the real migrations and exercises the real constraints. A
mock would have agreed with whatever the code did; the database does not. The
partial unique indexes, the CHECK constraints and transaction rollback are all
genuinely under test.

| File | Tests | Covers |
|---|---:|---|
| `tests/domain/billing.test.ts` | 33 | Cycles, proration, late fees, payment allocation, settlement, notice dates |
| `tests/domain/money-and-dates.test.ts` | 24 | Paise arithmetic, parsing and formatting, calendar helpers, CSV reading and writing |
| `tests/services/allocation.test.ts` | 17 | Reservation, concurrency, check-in, transfer, hold expiry |
| `tests/services/billing-and-payments.test.ts` | 30 | Billing runs, proration across a transfer, deposits, receipts, reversal, the gateway callback |
| `tests/services/checkout.test.ts` | 19 | Notice, inspection, deductions, approval, dispute reversal, refund |
| `tests/services/permissions.test.ts` | 36 | The permission catalogue, route access, property scope, record ownership, sessions, lockout, revocation |
| `tests/services/imports-and-notifications.test.ts` | 19 | Dry run, validation, applying an import, reminders, announcements, delivery |
| `tests/services/operations-verification.test.ts` | 5 | Document upload and access, expense totals, report totals, staff invitation and revocation |
| `tests/schema.test.ts` | 3 | Migrations apply once and are idempotent; reference data loads |
| `tests/conventions.test.ts` | 2 | Project conventions |

The eight Playwright tests cover staff sign-in, bed allocation, payment
recording, resident portal sign-in, maintenance-role 403 responses, expense and
finance CSV totals against the displayed figures, and layout at 375px and 768px.

## The acceptance criteria, asserted

The requirements document states an acceptance criterion for each capability.
The ones that are testable are tested directly:

| Requirement | Criterion | Test |
|---|---|---|
| FR-02 | Occupancy reconciles; a blocked bed cannot be allocated | "keeps a maintenance bed out of sellable capacity"; "refuses a bed that is out of service" |
| FR-03 | Concurrent assignment permits one winner | "lets exactly one of two simultaneous attempts win", plus a direct write to prove the constraint |
| FR-03 | A transfer preserves past billing | "closes the old stay and opens the new one, keeping both on the record" |
| FR-05 | A dry run writes nothing; invalid rows are isolated; a retry does not duplicate | "writes nothing to the resident records"; "isolates invalid rows"; "does nothing the second time it is applied" |
| FR-06 | Check-in updates occupancy and billing once | "activates the stay once, and a repeat changes nothing" |
| FR-07 | Rerunning a cycle creates no duplicates; a mid-month transfer reconciles | "skips a period that already has an invoice"; "splits one month across two rooms after a transfer" |
| FR-08 | Duplicate callbacks create one payment; a partial payment leaves the right dues | "treats a repeated callback as a no-op"; "leaves the right dues after a part payment" |
| FR-09 | The ledger agrees with invoices and receipts; revisions stay visible | "puts the invoice and the ledger back when a payment is reversed" |
| FR-10 | 10,000 less 2,000 of deductions refunds 8,000; a duplicate refund is prevented | "returns the deposit less authorised deductions"; "will not pay the refund twice" |
| FR-13 | One reminder per intended event; a failure is visible | "queues one dues reminder per invoice per day"; "records a failure when there is no address" |
| FR-14 | Maintenance staff see assigned work, not financial or identity records | "hides tickets assigned to somebody else"; "stops maintenance staff opening resident documents" |
| FR-17 | Plan limits are enforced consistently | Quota checks in `createProperty` and `assertBedQuota`, exercised through the service |

Every capability's criterion also ends "negative permission and retry tests
pass". `tests/services/permissions.test.ts` is that test: cross-property denial,
role denial, record ownership, revoked sessions and expired sessions.

## Edge cases deliberately covered

- A month that is not 30 days, and February in a leap year.
- A billing anchor that is not the 1st, so a period crosses a month boundary.
- A transfer mid-period where the two halves must add to exactly one month, at
  two different rents.
- A resident whose stay starts after the period ends — billed nothing, with a
  reason, rather than silently skipped.
- A payment larger than everything owed, held as an advance rather than lost.
- A deposit invoiced but only part paid: only what was received is held.
- A cheque that bounces: the reversal restores the invoice and the ledger, and
  both the original and the correction remain on the statement.
- A settlement where dues exceed the deposit: nothing refundable, and the
  resident still owes the difference.
- A disputed settlement, which cannot be approved until it is resolved.
- An import file with a duplicate phone number inside the file itself, which a
  per-row database check would not catch.
- A spreadsheet with a byte order mark, quoted commas and embedded newlines.
- A CSV value beginning with `=`, defused so a spreadsheet does not run it.
- A session that has expired, one that was revoked, and a token never issued.
- A malformed password hash, which returns false rather than throwing.

## What is not covered by automated tests

Stated plainly rather than implied:

- **Not every page has a browser test.** Playwright covers the critical sign-in,
  allocation, payment, portal, export and responsive flows; role-by-route access
  and the additional service workflows are covered by automated service tests.
- **No load testing.** The requirements ask for p95 under two seconds at 20,
  200 and 20,000 beds. Indexes are in place for the query patterns the screens
  use, and lists are paginated, but this is unmeasured.
- **PDF rendering is not asserted.** The routes are typed and exercised by hand;
  nothing checks the bytes.
- **Accessibility is not automated.** Keyboard navigation, focus order, labels,
  contrast and a 320px width were checked by hand. An axe pass in CI would be
  worth adding.

## One bug the tests found

Writing the checkout tests surfaced a real defect. The database correctly
refused a second open checkout for a resident, but the friendly conflict message
never appeared: Drizzle wraps the driver error in its own, and the constraint
name sits on the cause, so the match in `isUniqueViolation` failed and a raw
database error reached the screen. Fixed by searching the whole cause chain —
which also repaired the same silent problem for concurrent allocation and
duplicate refunds.
