-- HostelOps initial schema.
-- Mirrors lib/db/schema.ts. Status vocabularies are duplicated here as CHECK
-- constraints so that an invalid write fails at the database as well, and the
-- partial unique indexes near the bottom are what make bed allocation,
-- billing cycles, payment callbacks and reminders safe to retry.

CREATE TABLE plans (
  code            text PRIMARY KEY,
  name            text NOT NULL,
  price_paise     integer NOT NULL CHECK (price_paise >= 0),
  bed_quota       integer NOT NULL CHECK (bed_quota > 0),
  property_quota  integer NOT NULL CHECK (property_quota > 0),
  blurb           text NOT NULL DEFAULT '',
  features        jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_quote_only   boolean NOT NULL DEFAULT false,
  sort_order      integer NOT NULL DEFAULT 0
);

CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  slug        text NOT NULL,
  mode        text NOT NULL DEFAULT 'pg'
              CHECK (mode IN ('pg', 'private_hostel', 'college', 'school', 'enterprise')),
  timezone    text NOT NULL DEFAULT 'Asia/Kolkata',
  currency    text NOT NULL DEFAULT 'INR',
  is_demo     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX organizations_slug_key ON organizations (slug);

CREATE TABLE users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email             text NOT NULL,
  phone             text,
  name              text NOT NULL,
  password_hash     text NOT NULL,
  is_platform_admin boolean NOT NULL DEFAULT false,
  last_login_at     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (email);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash   text NOT NULL,
  user_agent   text,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  last_seen_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sessions_token_key ON sessions (token_hash);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE subscriptions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  plan_code          text NOT NULL REFERENCES plans (code),
  status             text NOT NULL DEFAULT 'trialing'
                     CHECK (status IN ('trialing', 'active', 'grace', 'suspended', 'closed')),
  trial_ends_at      timestamptz,
  current_period_end timestamptz,
  bed_quota          integer NOT NULL,
  property_quota     integer NOT NULL,
  grace_ends_at      timestamptz,
  closed_at          timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX subscriptions_org_key ON subscriptions (org_id);

CREATE TABLE properties (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                  uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  name                    text NOT NULL,
  code                    text NOT NULL,
  address_line            text,
  city                    text,
  state                   text,
  pincode                 text,
  contact_phone           text,
  contact_email           text,
  timezone                text NOT NULL DEFAULT 'Asia/Kolkata',
  billing_cycle           text NOT NULL DEFAULT 'monthly'
                          CHECK (billing_cycle IN ('monthly', 'quarterly', 'annual', 'semester')),
  billing_anchor_day      integer NOT NULL DEFAULT 1
                          CHECK (billing_anchor_day BETWEEN 1 AND 28),
  notice_period_days      integer NOT NULL DEFAULT 30 CHECK (notice_period_days >= 0),
  grace_days              integer NOT NULL DEFAULT 5 CHECK (grace_days >= 0),
  late_fee_paise          integer NOT NULL DEFAULT 0 CHECK (late_fee_paise >= 0),
  late_fee_percent_bps    integer NOT NULL DEFAULT 0 CHECK (late_fee_percent_bps >= 0),
  security_deposit_paise  integer NOT NULL DEFAULT 0 CHECK (security_deposit_paise >= 0),
  amenities               jsonb NOT NULL DEFAULT '[]'::jsonb,
  archived_at             timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX properties_org_code_key ON properties (org_id, code);
CREATE INDEX properties_org_idx ON properties (org_id);

CREATE TABLE memberships (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  org_id         uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  role           text NOT NULL CHECK (role IN (
                   'platform_super_admin', 'owner', 'institution_admin', 'hostel_admin',
                   'warden', 'accountant', 'security', 'mess', 'maintenance', 'housekeeping',
                   'admissions', 'medical_officer', 'resident', 'guardian', 'support_operator')),
  all_properties boolean NOT NULL DEFAULT false,
  invited_by     uuid REFERENCES users (id) ON DELETE SET NULL,
  invited_at     timestamptz,
  accepted_at    timestamptz,
  revoked_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX memberships_user_idx ON memberships (user_id);
CREATE INDEX memberships_org_idx ON memberships (org_id);

CREATE TABLE membership_properties (
  membership_id uuid NOT NULL REFERENCES memberships (id) ON DELETE CASCADE,
  property_id   uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  PRIMARY KEY (membership_id, property_id)
);

CREATE TABLE buildings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  name        text NOT NULL,
  floors      integer NOT NULL DEFAULT 1 CHECK (floors > 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX buildings_property_name_key ON buildings (property_id, name);

CREATE TABLE rooms (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id     uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  building_id     uuid REFERENCES buildings (id) ON DELETE SET NULL,
  code            text NOT NULL,
  floor           integer NOT NULL DEFAULT 0,
  room_type       text NOT NULL DEFAULT 'standard',
  capacity        integer NOT NULL CHECK (capacity > 0 AND capacity <= 20),
  base_rent_paise integer NOT NULL DEFAULT 0 CHECK (base_rent_paise >= 0),
  amenities       jsonb NOT NULL DEFAULT '[]'::jsonb,
  status          text NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'maintenance', 'archived')),
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX rooms_property_code_key ON rooms (property_id, code);
CREATE INDEX rooms_property_idx ON rooms (property_id);

CREATE TABLE beds (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  room_id     uuid NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
  label       text NOT NULL,
  rent_paise  integer CHECK (rent_paise IS NULL OR rent_paise >= 0),
  state       text NOT NULL DEFAULT 'vacant'
              CHECK (state IN ('vacant', 'reserved', 'occupied', 'cleaning', 'maintenance', 'blocked')),
  state_note  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX beds_room_label_key ON beds (room_id, label);
CREATE INDEX beds_property_idx ON beds (property_id);
CREATE INDEX beds_state_idx ON beds (property_id, state);

CREATE TABLE residents (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                     uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id                uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  user_id                    uuid REFERENCES users (id) ON DELETE SET NULL,
  code                       text NOT NULL,
  name                       text NOT NULL,
  email                      text,
  phone                      text NOT NULL,
  gender                     text,
  date_of_birth              date,
  emergency_contact_name     text,
  emergency_contact_phone    text,
  emergency_contact_relation text,
  permanent_address          text,
  status                     text NOT NULL DEFAULT 'onboarding' CHECK (status IN (
                               'onboarding', 'reserved', 'active', 'notice', 'checked_out', 'rejected')),
  verification_status        text NOT NULL DEFAULT 'pending'
                             CHECK (verification_status IN ('pending', 'verified', 'failed', 'not_required')),
  verification_note          text,
  agreement_accepted_at      timestamptz,
  rent_paise                 integer NOT NULL DEFAULT 0 CHECK (rent_paise >= 0),
  deposit_paise              integer NOT NULL DEFAULT 0 CHECK (deposit_paise >= 0),
  billing_cycle              text NOT NULL DEFAULT 'monthly'
                             CHECK (billing_cycle IN ('monthly', 'quarterly', 'annual', 'semester')),
  opening_balance_paise      integer NOT NULL DEFAULT 0,
  opening_balance_note       text,
  onboarding_step            text NOT NULL DEFAULT 'profile',
  invitation_token_hash      text,
  joined_at                  date,
  checked_in_at              timestamptz,
  checked_out_at             timestamptz,
  import_id                  uuid,
  created_by                 uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at                 timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX residents_org_code_key ON residents (org_id, code);
CREATE INDEX residents_property_status_idx ON residents (property_id, status);
CREATE INDEX residents_user_idx ON residents (user_id);
CREATE INDEX residents_phone_idx ON residents (org_id, phone);

CREATE TABLE resident_documents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  resident_id         uuid NOT NULL REFERENCES residents (id) ON DELETE CASCADE,
  kind                text NOT NULL
                      CHECK (kind IN ('identity', 'agreement', 'photo', 'payment_proof', 'other')),
  file_name           text NOT NULL,
  mime_type           text NOT NULL,
  size_bytes          integer NOT NULL CHECK (size_bytes > 0),
  content             text NOT NULL,
  verification_status text NOT NULL DEFAULT 'pending'
                      CHECK (verification_status IN ('pending', 'verified', 'failed', 'not_required')),
  verified_by         uuid REFERENCES users (id) ON DELETE SET NULL,
  verified_at         timestamptz,
  uploaded_by         uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX resident_documents_resident_idx ON resident_documents (resident_id);

CREATE TABLE allocations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id         uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  bed_id              uuid NOT NULL REFERENCES beds (id) ON DELETE RESTRICT,
  resident_id         uuid NOT NULL REFERENCES residents (id) ON DELETE CASCADE,
  status              text NOT NULL DEFAULT 'reserved'
                      CHECK (status IN ('reserved', 'active', 'closed', 'cancelled')),
  rent_paise          integer NOT NULL CHECK (rent_paise >= 0),
  start_date          date NOT NULL,
  end_date            date,
  hold_expires_at     timestamptz,
  reason              text,
  transferred_from_id uuid REFERENCES allocations (id) ON DELETE SET NULL,
  created_by          uuid REFERENCES users (id) ON DELETE SET NULL,
  closed_by           uuid REFERENCES users (id) ON DELETE SET NULL,
  closed_at           timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT allocations_dates_ordered CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX allocations_bed_idx ON allocations (bed_id);
CREATE INDEX allocations_resident_idx ON allocations (resident_id);
CREATE INDEX allocations_property_status_idx ON allocations (property_id, status);

-- One bed can hold at most one live allocation, and a resident can occupy at
-- most one bed. Two concurrent allocation attempts therefore produce exactly
-- one winner (FR-03) without any application-level locking.
CREATE UNIQUE INDEX allocations_one_live_per_bed
  ON allocations (bed_id) WHERE status IN ('reserved', 'active');
CREATE UNIQUE INDEX allocations_one_live_per_resident
  ON allocations (resident_id) WHERE status IN ('reserved', 'active');

CREATE TABLE stay_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  resident_id   uuid NOT NULL REFERENCES residents (id) ON DELETE CASCADE,
  allocation_id uuid REFERENCES allocations (id) ON DELETE SET NULL,
  type          text NOT NULL CHECK (type IN (
                  'profile_created', 'documents_submitted', 'verification_updated', 'bed_reserved',
                  'hold_released', 'checked_in', 'transferred', 'notice_given', 'notice_cancelled',
                  'checked_out', 'imported', 'portal_invited')),
  note          text,
  meta          jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  occurred_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stay_events_resident_idx ON stay_events (resident_id);

CREATE TABLE billing_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id      uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  cycle_key        text NOT NULL,
  period_start     date NOT NULL,
  period_end       date NOT NULL,
  invoices_created integer NOT NULL DEFAULT 0,
  invoices_skipped integer NOT NULL DEFAULT 0,
  total_paise      integer NOT NULL DEFAULT 0,
  report           jsonb NOT NULL DEFAULT '{}'::jsonb,
  run_by           uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_runs_property_idx ON billing_runs (property_id, cycle_key);

CREATE TABLE invoices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id     uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  resident_id     uuid NOT NULL REFERENCES residents (id) ON DELETE CASCADE,
  number          text NOT NULL,
  cycle_key       text NOT NULL,
  period_start    date,
  period_end      date,
  issue_date      date NOT NULL,
  due_date        date NOT NULL,
  status          text NOT NULL DEFAULT 'issued'
                  CHECK (status IN ('draft', 'issued', 'part_paid', 'paid', 'void')),
  subtotal_paise  integer NOT NULL DEFAULT 0,
  discount_paise  integer NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  late_fee_paise  integer NOT NULL DEFAULT 0 CHECK (late_fee_paise >= 0),
  total_paise     integer NOT NULL DEFAULT 0 CHECK (total_paise >= 0),
  paid_paise      integer NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
  notes           text,
  billing_run_id  uuid REFERENCES billing_runs (id) ON DELETE SET NULL,
  voided_at       timestamptz,
  void_reason     text,
  created_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoices_not_overpaid CHECK (paid_paise <= total_paise)
);
CREATE UNIQUE INDEX invoices_org_number_key ON invoices (org_id, number);
CREATE INDEX invoices_resident_idx ON invoices (resident_id);
CREATE INDEX invoices_property_status_idx ON invoices (property_id, status);
CREATE INDEX invoices_due_idx ON invoices (property_id, due_date);

-- Re-running a billing cycle must not create a second live invoice for the
-- same resident and period (FR-07).
CREATE UNIQUE INDEX invoices_one_live_per_cycle
  ON invoices (resident_id, cycle_key) WHERE status <> 'void';

CREATE TABLE invoice_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id   uuid NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN (
                 'rent', 'deposit', 'utility', 'service', 'late_fee', 'discount',
                 'opening_balance', 'other')),
  description  text NOT NULL,
  quantity     integer NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_paise   integer NOT NULL,
  amount_paise integer NOT NULL,
  meta         jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX invoice_lines_invoice_idx ON invoice_lines (invoice_id);

CREATE TABLE payments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id         uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  resident_id         uuid NOT NULL REFERENCES residents (id) ON DELETE CASCADE,
  receipt_number      text,
  amount_paise        integer NOT NULL CHECK (amount_paise > 0),
  method              text NOT NULL
                      CHECK (method IN ('cash', 'upi', 'bank_transfer', 'card', 'cheque', 'online')),
  status              text NOT NULL DEFAULT 'succeeded'
                      CHECK (status IN ('pending', 'succeeded', 'failed', 'reversed')),
  reference           text,
  provider_payment_id text,
  provider_fee_paise  integer NOT NULL DEFAULT 0 CHECK (provider_fee_paise >= 0),
  idempotency_key     text NOT NULL,
  received_at         timestamptz NOT NULL DEFAULT now(),
  settled_at          timestamptz,
  reconciled_at       timestamptz,
  reconciled_by       uuid REFERENCES users (id) ON DELETE SET NULL,
  failure_reason      text,
  notes               text,
  is_deposit          boolean NOT NULL DEFAULT false,
  recorded_by         uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
-- A retried gateway callback or a double-submitted receipt form resolves to the
-- same row rather than a second payment (FR-08).
CREATE UNIQUE INDEX payments_idempotency_key ON payments (org_id, idempotency_key);
CREATE UNIQUE INDEX payments_provider_key
  ON payments (provider_payment_id) WHERE provider_payment_id IS NOT NULL;
CREATE INDEX payments_resident_idx ON payments (resident_id);
CREATE INDEX payments_property_idx ON payments (property_id, received_at);

CREATE TABLE payment_allocations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id   uuid NOT NULL REFERENCES payments (id) ON DELETE CASCADE,
  invoice_id   uuid NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_allocations_payment_idx ON payment_allocations (payment_id);
CREATE INDEX payment_allocations_invoice_idx ON payment_allocations (invoice_id);

CREATE TABLE ledger_entries (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id        uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  resident_id        uuid NOT NULL REFERENCES residents (id) ON DELETE CASCADE,
  type               text NOT NULL CHECK (type IN (
                       'charge', 'payment', 'late_fee', 'discount', 'deposit_in', 'deposit_out',
                       'refund', 'adjustment', 'write_off', 'opening_balance', 'reversal')),
  description        text NOT NULL,
  debit_paise        integer NOT NULL DEFAULT 0 CHECK (debit_paise >= 0),
  credit_paise       integer NOT NULL DEFAULT 0 CHECK (credit_paise >= 0),
  is_deposit         boolean NOT NULL DEFAULT false,
  source_table       text,
  source_id          uuid,
  reverses_entry_id  uuid REFERENCES ledger_entries (id) ON DELETE SET NULL,
  reason             text,
  occurred_at        timestamptz NOT NULL DEFAULT now(),
  created_by         uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ledger_single_sided CHECK (
    (debit_paise > 0 AND credit_paise = 0) OR (credit_paise > 0 AND debit_paise = 0))
);
CREATE INDEX ledger_resident_idx ON ledger_entries (resident_id, occurred_at);
CREATE INDEX ledger_property_idx ON ledger_entries (property_id, occurred_at);

CREATE TABLE expenses (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id  uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  category     text NOT NULL CHECK (category IN (
                 'salary', 'utilities', 'maintenance', 'groceries', 'housekeeping', 'rent',
                 'compliance', 'other')),
  vendor       text,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  spent_on     date NOT NULL,
  reference    text,
  note         text,
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX expenses_property_idx ON expenses (property_id, spent_on);

CREATE TABLE checkouts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id         uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  resident_id         uuid NOT NULL REFERENCES residents (id) ON DELETE CASCADE,
  allocation_id       uuid REFERENCES allocations (id) ON DELETE SET NULL,
  status              text NOT NULL DEFAULT 'notice' CHECK (status IN (
                        'notice', 'inspected', 'disputed', 'approved', 'completed', 'cancelled')),
  notice_at           timestamptz NOT NULL DEFAULT now(),
  notice_by           uuid REFERENCES users (id) ON DELETE SET NULL,
  notice_by_label     text,
  requested_exit_date date NOT NULL,
  computed_exit_date  date NOT NULL,
  notice_period_days  integer NOT NULL,
  notice_reason       text,
  inspection_note     text,
  inspected_at        timestamptz,
  inspected_by        uuid REFERENCES users (id) ON DELETE SET NULL,
  deposit_paise       integer NOT NULL DEFAULT 0 CHECK (deposit_paise >= 0),
  dues_paise          integer NOT NULL DEFAULT 0,
  deductions_paise    integer NOT NULL DEFAULT 0 CHECK (deductions_paise >= 0),
  refundable_paise    integer NOT NULL DEFAULT 0,
  dispute_note        text,
  approved_by         uuid REFERENCES users (id) ON DELETE SET NULL,
  approved_at         timestamptz,
  exit_confirmed_at   timestamptz,
  cancelled_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checkouts_property_status_idx ON checkouts (property_id, status);
-- A resident has at most one checkout in progress; the original notice row is
-- preserved rather than overwritten (FR-10).
CREATE UNIQUE INDEX checkouts_one_open_per_resident
  ON checkouts (resident_id) WHERE status IN ('notice', 'inspected', 'disputed', 'approved');

CREATE TABLE checkout_deductions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id  uuid NOT NULL REFERENCES checkouts (id) ON DELETE CASCADE,
  reason       text NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checkout_deductions_checkout_idx ON checkout_deductions (checkout_id);

CREATE TABLE refunds (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  checkout_id     uuid NOT NULL REFERENCES checkouts (id) ON DELETE CASCADE,
  resident_id     uuid NOT NULL REFERENCES residents (id) ON DELETE CASCADE,
  amount_paise    integer NOT NULL CHECK (amount_paise > 0),
  method          text NOT NULL
                  CHECK (method IN ('cash', 'upi', 'bank_transfer', 'card', 'cheque', 'online')),
  reference       text,
  idempotency_key text NOT NULL,
  processed_by    uuid REFERENCES users (id) ON DELETE SET NULL,
  processed_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX refunds_idempotency_key ON refunds (org_id, idempotency_key);
-- A settlement can be refunded once (FR-10).
CREATE UNIQUE INDEX refunds_one_per_checkout ON refunds (checkout_id);

CREATE TABLE tickets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id     uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  number          text NOT NULL,
  resident_id     uuid REFERENCES residents (id) ON DELETE SET NULL,
  room_id         uuid REFERENCES rooms (id) ON DELETE SET NULL,
  category        text NOT NULL CHECK (category IN (
                    'electrical', 'plumbing', 'furniture', 'cleaning', 'internet', 'appliance',
                    'safety', 'other')),
  priority        text NOT NULL DEFAULT 'normal'
                  CHECK (priority IN ('low', 'normal', 'high', 'emergency')),
  title           text NOT NULL,
  description     text NOT NULL,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN (
                    'open', 'assigned', 'in_progress', 'resolved', 'closed', 'reopened')),
  assigned_to     uuid REFERENCES users (id) ON DELETE SET NULL,
  assigned_team   text,
  sla_due_at      timestamptz,
  resolved_at     timestamptz,
  resolution_note text,
  closed_at       timestamptz,
  reopen_count    integer NOT NULL DEFAULT 0,
  created_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tickets_org_number_key ON tickets (org_id, number);
CREATE INDEX tickets_property_status_idx ON tickets (property_id, status);
CREATE INDEX tickets_resident_idx ON tickets (resident_id);

CREATE TABLE ticket_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id     uuid NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  type          text NOT NULL,
  note          text,
  from_status   text,
  to_status     text,
  actor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  actor_label   text,
  occurred_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_events_ticket_idx ON ticket_events (ticket_id);

CREATE TABLE tasks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id  uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  title        text NOT NULL,
  detail       text,
  assigned_to  uuid REFERENCES users (id) ON DELETE SET NULL,
  due_on       date,
  status       text NOT NULL DEFAULT 'open'
               CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
  completed_at timestamptz,
  created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasks_property_status_idx ON tasks (property_id, status);

CREATE TABLE announcements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id     uuid REFERENCES properties (id) ON DELETE CASCADE,
  title           text NOT NULL,
  body            text NOT NULL,
  audience        jsonb NOT NULL DEFAULT '[]'::jsonb,
  channels        jsonb NOT NULL DEFAULT '[]'::jsonb,
  status          text NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'scheduled', 'sent', 'cancelled')),
  scheduled_for   timestamptz,
  sent_at         timestamptz,
  recipient_count integer NOT NULL DEFAULT 0,
  created_by      uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX announcements_org_idx ON announcements (org_id, created_at);

CREATE TABLE notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  resident_id     uuid REFERENCES residents (id) ON DELETE CASCADE,
  user_id         uuid REFERENCES users (id) ON DELETE CASCADE,
  announcement_id uuid REFERENCES announcements (id) ON DELETE CASCADE,
  channel         text NOT NULL CHECK (channel IN ('in_app', 'email', 'whatsapp')),
  template        text NOT NULL,
  subject         text NOT NULL,
  body            text NOT NULL,
  dedupe_key      text NOT NULL,
  status          text NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued', 'sent', 'failed', 'suppressed')),
  failure_reason  text,
  scheduled_for   timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  read_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- One reminder per intended event, however many times the job runs (FR-13).
CREATE UNIQUE INDEX notifications_dedupe_key ON notifications (org_id, dedupe_key);
CREATE INDEX notifications_resident_idx ON notifications (resident_id, created_at);

CREATE TABLE imports (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                 uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  property_id            uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  kind                   text NOT NULL DEFAULT 'residents',
  file_name              text NOT NULL,
  batch_key              text NOT NULL,
  status                 text NOT NULL DEFAULT 'staged'
                         CHECK (status IN ('staged', 'applied', 'failed', 'discarded')),
  rows_total             integer NOT NULL DEFAULT 0,
  rows_valid             integer NOT NULL DEFAULT 0,
  rows_invalid           integer NOT NULL DEFAULT 0,
  rows_imported          integer NOT NULL DEFAULT 0,
  rows_skipped           integer NOT NULL DEFAULT 0,
  opening_balance_source text,
  report                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by             uuid REFERENCES users (id) ON DELETE SET NULL,
  applied_at             timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now()
);
-- Re-uploading the same file content is recognised instead of duplicated (FR-05).
CREATE UNIQUE INDEX imports_batch_key ON imports (org_id, batch_key);

CREATE TABLE import_rows (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id   uuid NOT NULL REFERENCES imports (id) ON DELETE CASCADE,
  row_number  integer NOT NULL,
  raw         jsonb NOT NULL,
  errors      jsonb NOT NULL DEFAULT '[]'::jsonb,
  status      text NOT NULL DEFAULT 'valid',
  resident_id uuid REFERENCES residents (id) ON DELETE SET NULL
);
CREATE INDEX import_rows_import_idx ON import_rows (import_id);

CREATE TABLE audit_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid REFERENCES organizations (id) ON DELETE CASCADE,
  property_id   uuid REFERENCES properties (id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  actor_label   text,
  actor_role    text,
  action        text NOT NULL,
  entity        text NOT NULL,
  entity_id     uuid,
  reason        text,
  before        jsonb,
  after         jsonb,
  occurred_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_org_idx ON audit_logs (org_id, occurred_at);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity, entity_id);

CREATE TABLE support_cases (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  number      text NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  priority    text NOT NULL DEFAULT 'normal'
              CHECK (priority IN ('low', 'normal', 'high', 'emergency')),
  status      text NOT NULL DEFAULT 'open'
              CHECK (status IN ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
  created_by  uuid REFERENCES users (id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX support_cases_number_key ON support_cases (number);

CREATE TABLE support_messages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id        uuid NOT NULL REFERENCES support_cases (id) ON DELETE CASCADE,
  author_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  author_label   text NOT NULL,
  body           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_case_idx ON support_messages (case_id);

CREATE TABLE support_access_grants (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  platform_user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reason           text NOT NULL,
  granted_by       uuid REFERENCES users (id) ON DELETE SET NULL,
  expires_at       timestamptz NOT NULL,
  revoked_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_grants_org_idx ON support_access_grants (org_id);
