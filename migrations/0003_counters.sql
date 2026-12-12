-- Per-organisation counters for the identifiers people read out loud: resident
-- codes, invoice and receipt numbers, tickets and support cases.
--
-- A single UPSERT ... RETURNING hands out the next value atomically, so two
-- concurrent billing runs cannot be given the same invoice number.

CREATE TABLE counters (
  org_id uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  scope  text NOT NULL,
  value  integer NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, scope)
);
