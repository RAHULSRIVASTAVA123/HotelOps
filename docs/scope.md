# Scope

What was built, what was left, and the reasoning. The requirements document is
explicit that nothing in it is approved scope and that Phase 1 is the commercial
MVP, so Phase 1 is what this build finishes.

## Built — Phase 1, FR-01 to FR-17

All seventeen, end to end: schema, rules, screens, exports and tests. The
README maps each to where it lives.

Beyond the letter of Phase 1, three things from the non-functional requirements
were treated as part of the work rather than as extras, because retrofitting
them is expensive:

- **The audit trail.** Actor, time, action, scope, reason and safe before and
  after values, written inside the same transaction as the change, so a
  rolled-back action leaves no misleading entry. Document views are recorded.
- **Multi-tenancy.** Every table carries its organisation, every query is
  scoped, and cross-property denial is tested.
- **Portability.** Scoped CSV export everywhere and PDF invoices and receipts.
  A lapsed subscription makes an account read-only; it never withholds records.

## Left out, and why

**Phase 2 — the institutional module.** Attendance and roll calls (FR-18),
leave and gate passes (FR-19), visitors and the gate desk (FR-20), emergency
and safeguarding (FR-21), the guardian portal (FR-22), mess (FR-23), assets
(FR-25), housekeeping and laundry (FR-26), inspections (FR-27), staff schedules
(FR-28), health records (FR-29), admissions and academic sessions (FR-30).

These are coherent as a group and belong to a different buyer: a campus, not a
PG owner. Half-building them would have produced screens with no workflow
behind them. The schema does not block them — roles, properties, residents and
the audit trail are already in place, and `enums.ts` already carries the roles
they need.

**Phase 2 — advanced finance and approvals (FR-32).** Maker-checker thresholds
are designed for rather than implemented: refund approval is already a separate
permission from recording one, and settlement approval is a distinct step with
its own audit entry. Configurable thresholds would build on that.

**Phase 2 — offline capture (FR-33).** The hardest item in the document and the
easiest to do badly. Queued writes with conflict review need the workflows they
queue to be settled first.

**Phase 3 and beyond.** Analytics and automation (FR-36), enterprise controls
(FR-37), community services (FR-38), the marketplace (FR-39) and hardware
(FR-40) all depend on adoption the product does not yet have.

**FR-41, optional model-generated summaries and forecasting.** Listed as future
and deliberately not built. Everything in the product that could have used a
model — reminders, overdue flags, response targets, renewal alerts — is a rule
with a threshold a person can read, change and explain to a resident. The
requirements make the same argument.

## Modelled rather than connected

Three dependencies are simulated. In each case the part that affects
correctness is real, and the interface says which is which.

**The payment gateway.** No provider account exists, so there is a sandbox
checkout. What it models is what matters: the provider — not the browser —
confirms a payment, it does so with a signed server-to-server callback, and it
may send that callback more than once. The portal offers a "send it twice"
option so a reviewer can watch one receipt come out of two callbacks. Swapping
in a real provider means replacing one module and keeping the webhook route.

**Email and WhatsApp.** No sending account exists. Messages are queued, given a
delivery status, and shown in a delivery log; a recipient with no address on
file is recorded as a failure, which is the behaviour the requirements ask to be
visible. In-app notices are delivered for real and are what the portal shows.

**Document storage.** Uploads are stored in the database as base64, capped at
2 MB, with type checks and authorisation on every read. Correct for a review
build; object storage with signed URLs is the production answer, and the
service boundary is already in the right place for it.

## Known limitations

- Buildings and blocks exist in the schema but have no management screen; rooms
  carry a floor, which is what the occupancy board needs.
- Multi-currency is out: amounts are paise and the formatting is `en-IN`.
- Regional languages (FR-34) are not implemented. Strings are not externalised,
  which is the first thing a translation pass would have to change.
- The seeded demo organisation is flagged, labelled in the interface and
  excluded from nothing else; it shares the production code path exactly.
