import { relations } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  AllocationStatus,
  AnnouncementStatus,
  BedState,
  BillingCycle,
  CheckoutStatus,
  DocumentKind,
  ExpenseCategory,
  ImportStatus,
  InvoiceLineKind,
  InvoiceStatus,
  LedgerEntryType,
  NotificationChannel,
  NotificationStatus,
  OrgMode,
  PaymentMethod,
  PaymentStatus,
  ResidentStatus,
  RoleName,
  RoomStatus,
  StayEventType,
  SubscriptionStatus,
  SupportCaseStatus,
  TaskStatus,
  TicketCategory,
  TicketPriority,
  TicketStatus,
  VerificationStatus,
} from "@/lib/domain/enums";

const pk = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/* ------------------------------------------------------------------ *
 * Platform
 * ------------------------------------------------------------------ */

export const plans = pgTable("plans", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  pricePaise: integer("price_paise").notNull(),
  bedQuota: integer("bed_quota").notNull(),
  propertyQuota: integer("property_quota").notNull(),
  blurb: text("blurb").notNull().default(""),
  features: jsonb("features").$type<string[]>().notNull().default([]),
  isQuoteOnly: boolean("is_quote_only").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const organizations = pgTable(
  "organizations",
  {
    id: pk(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    mode: text("mode").$type<OrgMode>().notNull().default("pg"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    currency: text("currency").notNull().default("INR"),
    isDemo: boolean("is_demo").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("organizations_slug_key").on(t.slug)],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    planCode: text("plan_code")
      .notNull()
      .references(() => plans.code),
    status: text("status").$type<SubscriptionStatus>().notNull().default("trialing"),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    bedQuota: integer("bed_quota").notNull(),
    propertyQuota: integer("property_quota").notNull(),
    graceEndsAt: timestamp("grace_ends_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("subscriptions_org_key").on(t.orgId)],
);

/* ------------------------------------------------------------------ *
 * Identity and access
 * ------------------------------------------------------------------ */

export const users = pgTable(
  "users",
  {
    id: pk(),
    email: text("email").notNull(),
    phone: text("phone"),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_key").on(t.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: pk(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    userAgent: text("user_agent"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sessions_token_key").on(t.tokenHash),
    index("sessions_user_idx").on(t.userId),
  ],
);

export const loginAttempts = pgTable("login_attempts", {
  keyHash: text("key_hash").primaryKey(),
  failureCount: integer("failure_count").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull(),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const properties = pgTable(
  "properties",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    code: text("code").notNull(),
    addressLine: text("address_line"),
    city: text("city"),
    state: text("state"),
    pincode: text("pincode"),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    billingCycle: text("billing_cycle").$type<BillingCycle>().notNull().default("monthly"),
    billingAnchorDay: integer("billing_anchor_day").notNull().default(1),
    noticePeriodDays: integer("notice_period_days").notNull().default(30),
    graceDays: integer("grace_days").notNull().default(5),
    lateFeePaise: integer("late_fee_paise").notNull().default(0),
    lateFeePercentBps: integer("late_fee_percent_bps").notNull().default(0),
    securityDepositPaise: integer("security_deposit_paise").notNull().default(0),
    amenities: jsonb("amenities").$type<string[]>().notNull().default([]),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("properties_org_code_key").on(t.orgId, t.code),
    index("properties_org_idx").on(t.orgId),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    id: pk(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    role: text("role").$type<RoleName>().notNull(),
    allProperties: boolean("all_properties").notNull().default(false),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("memberships_user_idx").on(t.userId), index("memberships_org_idx").on(t.orgId)],
);

export const membershipProperties = pgTable(
  "membership_properties",
  {
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.membershipId, t.propertyId] })],
);

/* ------------------------------------------------------------------ *
 * Inventory
 * ------------------------------------------------------------------ */

export const buildings = pgTable(
  "buildings",
  {
    id: pk(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    floors: integer("floors").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("buildings_property_name_key").on(t.propertyId, t.name)],
);

export const rooms = pgTable(
  "rooms",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    buildingId: uuid("building_id").references(() => buildings.id, { onDelete: "set null" }),
    code: text("code").notNull(),
    floor: integer("floor").notNull().default(0),
    roomType: text("room_type").notNull().default("standard"),
    capacity: integer("capacity").notNull(),
    baseRentPaise: integer("base_rent_paise").notNull().default(0),
    amenities: jsonb("amenities").$type<string[]>().notNull().default([]),
    status: text("status").$type<RoomStatus>().notNull().default("active"),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("rooms_property_code_key").on(t.propertyId, t.code),
    index("rooms_property_idx").on(t.propertyId),
  ],
);

export const beds = pgTable(
  "beds",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    rentPaise: integer("rent_paise"),
    state: text("state").$type<BedState>().notNull().default("vacant"),
    stateNote: text("state_note"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("beds_room_label_key").on(t.roomId, t.label),
    index("beds_property_idx").on(t.propertyId),
    index("beds_state_idx").on(t.propertyId, t.state),
  ],
);

/* ------------------------------------------------------------------ *
 * Residents
 * ------------------------------------------------------------------ */

export const residents = pgTable(
  "residents",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone").notNull(),
    gender: text("gender"),
    dateOfBirth: date("date_of_birth"),
    emergencyContactName: text("emergency_contact_name"),
    emergencyContactPhone: text("emergency_contact_phone"),
    emergencyContactRelation: text("emergency_contact_relation"),
    permanentAddress: text("permanent_address"),
    status: text("status").$type<ResidentStatus>().notNull().default("onboarding"),
    verificationStatus: text("verification_status")
      .$type<VerificationStatus>()
      .notNull()
      .default("pending"),
    verificationNote: text("verification_note"),
    agreementAcceptedAt: timestamp("agreement_accepted_at", { withTimezone: true }),
    rentPaise: integer("rent_paise").notNull().default(0),
    depositPaise: integer("deposit_paise").notNull().default(0),
    billingCycle: text("billing_cycle").$type<BillingCycle>().notNull().default("monthly"),
    openingBalancePaise: integer("opening_balance_paise").notNull().default(0),
    openingBalanceNote: text("opening_balance_note"),
    onboardingStep: text("onboarding_step").notNull().default("profile"),
    invitationTokenHash: text("invitation_token_hash"),
    joinedAt: date("joined_at"),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
    checkedOutAt: timestamp("checked_out_at", { withTimezone: true }),
    importId: uuid("import_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("residents_org_code_key").on(t.orgId, t.code),
    index("residents_property_status_idx").on(t.propertyId, t.status),
    index("residents_user_idx").on(t.userId),
    index("residents_phone_idx").on(t.orgId, t.phone),
  ],
);

export const residentDocuments = pgTable(
  "resident_documents",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    residentId: uuid("resident_id")
      .notNull()
      .references(() => residents.id, { onDelete: "cascade" }),
    kind: text("kind").$type<DocumentKind>().notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    content: text("content").notNull(),
    verificationStatus: text("verification_status")
      .$type<VerificationStatus>()
      .notNull()
      .default("pending"),
    verifiedBy: uuid("verified_by").references(() => users.id, { onDelete: "set null" }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("resident_documents_resident_idx").on(t.residentId)],
);

/* ------------------------------------------------------------------ *
 * Allocation
 * ------------------------------------------------------------------ */

export const allocations = pgTable(
  "allocations",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    bedId: uuid("bed_id")
      .notNull()
      .references(() => beds.id, { onDelete: "restrict" }),
    residentId: uuid("resident_id")
      .notNull()
      .references(() => residents.id, { onDelete: "cascade" }),
    status: text("status").$type<AllocationStatus>().notNull().default("reserved"),
    rentPaise: integer("rent_paise").notNull(),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    reason: text("reason"),
    transferredFromId: uuid("transferred_from_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("allocations_bed_idx").on(t.bedId),
    index("allocations_resident_idx").on(t.residentId),
    index("allocations_property_status_idx").on(t.propertyId, t.status),
  ],
);

export const stayEvents = pgTable(
  "stay_events",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    residentId: uuid("resident_id")
      .notNull()
      .references(() => residents.id, { onDelete: "cascade" }),
    allocationId: uuid("allocation_id").references(() => allocations.id, { onDelete: "set null" }),
    type: text("type").$type<StayEventType>().notNull(),
    note: text("note"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("stay_events_resident_idx").on(t.residentId)],
);

/* ------------------------------------------------------------------ *
 * Finance
 * ------------------------------------------------------------------ */

export const billingRuns = pgTable(
  "billing_runs",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    cycleKey: text("cycle_key").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    invoicesCreated: integer("invoices_created").notNull().default(0),
    invoicesSkipped: integer("invoices_skipped").notNull().default(0),
    totalPaise: integer("total_paise").notNull().default(0),
    report: jsonb("report").$type<Record<string, unknown>>().notNull().default({}),
    runBy: uuid("run_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("billing_runs_property_idx").on(t.propertyId, t.cycleKey)],
);

export const invoices = pgTable(
  "invoices",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    residentId: uuid("resident_id")
      .notNull()
      .references(() => residents.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    cycleKey: text("cycle_key").notNull(),
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    issueDate: date("issue_date").notNull(),
    dueDate: date("due_date").notNull(),
    status: text("status").$type<InvoiceStatus>().notNull().default("issued"),
    subtotalPaise: integer("subtotal_paise").notNull().default(0),
    discountPaise: integer("discount_paise").notNull().default(0),
    lateFeePaise: integer("late_fee_paise").notNull().default(0),
    totalPaise: integer("total_paise").notNull().default(0),
    paidPaise: integer("paid_paise").notNull().default(0),
    notes: text("notes"),
    billingRunId: uuid("billing_run_id").references(() => billingRuns.id, { onDelete: "set null" }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("invoices_org_number_key").on(t.orgId, t.number),
    index("invoices_resident_idx").on(t.residentId),
    index("invoices_property_status_idx").on(t.propertyId, t.status),
    index("invoices_due_idx").on(t.propertyId, t.dueDate),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: pk(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    kind: text("kind").$type<InvoiceLineKind>().notNull(),
    description: text("description").notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitPaise: integer("unit_paise").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("invoice_lines_invoice_idx").on(t.invoiceId)],
);

export const payments = pgTable(
  "payments",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    residentId: uuid("resident_id")
      .notNull()
      .references(() => residents.id, { onDelete: "cascade" }),
    receiptNumber: text("receipt_number"),
    amountPaise: integer("amount_paise").notNull(),
    method: text("method").$type<PaymentMethod>().notNull(),
    status: text("status").$type<PaymentStatus>().notNull().default("succeeded"),
    reference: text("reference"),
    providerPaymentId: text("provider_payment_id"),
    providerFeePaise: integer("provider_fee_paise").notNull().default(0),
    idempotencyKey: text("idempotency_key").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    reconciledBy: uuid("reconciled_by").references(() => users.id, { onDelete: "set null" }),
    failureReason: text("failure_reason"),
    notes: text("notes"),
    isDeposit: boolean("is_deposit").notNull().default(false),
    recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("payments_idempotency_key").on(t.orgId, t.idempotencyKey),
    index("payments_resident_idx").on(t.residentId),
    index("payments_property_idx").on(t.propertyId, t.receivedAt),
  ],
);

export const paymentAllocations = pgTable(
  "payment_allocations",
  {
    id: pk(),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    amountPaise: integer("amount_paise").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("payment_allocations_payment_idx").on(t.paymentId),
    index("payment_allocations_invoice_idx").on(t.invoiceId),
  ],
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    residentId: uuid("resident_id")
      .notNull()
      .references(() => residents.id, { onDelete: "cascade" }),
    type: text("type").$type<LedgerEntryType>().notNull(),
    description: text("description").notNull(),
    debitPaise: integer("debit_paise").notNull().default(0),
    creditPaise: integer("credit_paise").notNull().default(0),
    isDeposit: boolean("is_deposit").notNull().default(false),
    sourceTable: text("source_table"),
    sourceId: uuid("source_id"),
    reversesEntryId: uuid("reverses_entry_id"),
    reason: text("reason"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("ledger_resident_idx").on(t.residentId, t.occurredAt),
    index("ledger_property_idx").on(t.propertyId, t.occurredAt),
  ],
);

export const expenses = pgTable(
  "expenses",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    category: text("category").$type<ExpenseCategory>().notNull(),
    vendor: text("vendor"),
    amountPaise: integer("amount_paise").notNull(),
    spentOn: date("spent_on").notNull(),
    reference: text("reference"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("expenses_property_idx").on(t.propertyId, t.spentOn)],
);

/* ------------------------------------------------------------------ *
 * Checkout and settlement
 * ------------------------------------------------------------------ */

export const checkouts = pgTable(
  "checkouts",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    residentId: uuid("resident_id")
      .notNull()
      .references(() => residents.id, { onDelete: "cascade" }),
    allocationId: uuid("allocation_id").references(() => allocations.id, { onDelete: "set null" }),
    status: text("status").$type<CheckoutStatus>().notNull().default("notice"),
    noticeAt: timestamp("notice_at", { withTimezone: true }).notNull().defaultNow(),
    noticeBy: uuid("notice_by").references(() => users.id, { onDelete: "set null" }),
    noticeByLabel: text("notice_by_label"),
    requestedExitDate: date("requested_exit_date").notNull(),
    computedExitDate: date("computed_exit_date").notNull(),
    noticePeriodDays: integer("notice_period_days").notNull(),
    noticeReason: text("notice_reason"),
    inspectionNote: text("inspection_note"),
    inspectedAt: timestamp("inspected_at", { withTimezone: true }),
    inspectedBy: uuid("inspected_by").references(() => users.id, { onDelete: "set null" }),
    depositPaise: integer("deposit_paise").notNull().default(0),
    duesPaise: integer("dues_paise").notNull().default(0),
    deductionsPaise: integer("deductions_paise").notNull().default(0),
    refundablePaise: integer("refundable_paise").notNull().default(0),
    disputeNote: text("dispute_note"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    exitConfirmedAt: timestamp("exit_confirmed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("checkouts_property_status_idx").on(t.propertyId, t.status)],
);

export const checkoutDeductions = pgTable(
  "checkout_deductions",
  {
    id: pk(),
    checkoutId: uuid("checkout_id")
      .notNull()
      .references(() => checkouts.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("checkout_deductions_checkout_idx").on(t.checkoutId)],
);

export const refunds = pgTable(
  "refunds",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    checkoutId: uuid("checkout_id")
      .notNull()
      .references(() => checkouts.id, { onDelete: "cascade" }),
    residentId: uuid("resident_id")
      .notNull()
      .references(() => residents.id, { onDelete: "cascade" }),
    amountPaise: integer("amount_paise").notNull(),
    method: text("method").$type<PaymentMethod>().notNull(),
    reference: text("reference"),
    idempotencyKey: text("idempotency_key").notNull(),
    processedBy: uuid("processed_by").references(() => users.id, { onDelete: "set null" }),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("refunds_idempotency_key").on(t.orgId, t.idempotencyKey)],
);

/* ------------------------------------------------------------------ *
 * Operations
 * ------------------------------------------------------------------ */

export const tickets = pgTable(
  "tickets",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    residentId: uuid("resident_id").references(() => residents.id, { onDelete: "set null" }),
    roomId: uuid("room_id").references(() => rooms.id, { onDelete: "set null" }),
    category: text("category").$type<TicketCategory>().notNull(),
    priority: text("priority").$type<TicketPriority>().notNull().default("normal"),
    title: text("title").notNull(),
    description: text("description").notNull(),
    status: text("status").$type<TicketStatus>().notNull().default("open"),
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
    assignedTeam: text("assigned_team"),
    slaDueAt: timestamp("sla_due_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    reopenCount: integer("reopen_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("tickets_org_number_key").on(t.orgId, t.number),
    index("tickets_property_status_idx").on(t.propertyId, t.status),
    index("tickets_resident_idx").on(t.residentId),
  ],
);

export const ticketEvents = pgTable(
  "ticket_events",
  {
    id: pk(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    note: text("note"),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    actorLabel: text("actor_label"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ticket_events_ticket_idx").on(t.ticketId)],
);

export const tasks = pgTable(
  "tasks",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    detail: text("detail"),
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
    dueOn: date("due_on"),
    status: text("status").$type<TaskStatus>().notNull().default("open"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("tasks_property_status_idx").on(t.propertyId, t.status)],
);

export const announcements = pgTable(
  "announcements",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    audience: jsonb("audience").$type<string[]>().notNull().default([]),
    channels: jsonb("channels").$type<NotificationChannel[]>().notNull().default([]),
    status: text("status").$type<AnnouncementStatus>().notNull().default("draft"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    recipientCount: integer("recipient_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("announcements_org_idx").on(t.orgId, t.createdAt)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    residentId: uuid("resident_id").references(() => residents.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    announcementId: uuid("announcement_id").references(() => announcements.id, {
      onDelete: "cascade",
    }),
    channel: text("channel").$type<NotificationChannel>().notNull(),
    template: text("template").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status").$type<NotificationStatus>().notNull().default("queued"),
    failureReason: text("failure_reason"),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("notifications_dedupe_key").on(t.orgId, t.dedupeKey),
    index("notifications_resident_idx").on(t.residentId, t.createdAt),
  ],
);

/* ------------------------------------------------------------------ *
 * Migration, audit and support
 * ------------------------------------------------------------------ */

export const imports = pgTable(
  "imports",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("residents"),
    fileName: text("file_name").notNull(),
    batchKey: text("batch_key").notNull(),
    status: text("status").$type<ImportStatus>().notNull().default("staged"),
    rowsTotal: integer("rows_total").notNull().default(0),
    rowsValid: integer("rows_valid").notNull().default(0),
    rowsInvalid: integer("rows_invalid").notNull().default(0),
    rowsImported: integer("rows_imported").notNull().default(0),
    rowsSkipped: integer("rows_skipped").notNull().default(0),
    openingBalanceSource: text("opening_balance_source"),
    report: jsonb("report").$type<Record<string, unknown>>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("imports_batch_key").on(t.orgId, t.batchKey)],
);

export const importRows = pgTable(
  "import_rows",
  {
    id: pk(),
    importId: uuid("import_id")
      .notNull()
      .references(() => imports.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    raw: jsonb("raw").$type<Record<string, string>>().notNull(),
    errors: jsonb("errors").$type<string[]>().notNull().default([]),
    status: text("status").notNull().default("valid"),
    residentId: uuid("resident_id").references(() => residents.id, { onDelete: "set null" }),
  },
  (t) => [index("import_rows_import_idx").on(t.importId)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: pk(),
    orgId: uuid("org_id").references(() => organizations.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    actorLabel: text("actor_label"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: uuid("entity_id"),
    reason: text("reason"),
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    after: jsonb("after").$type<Record<string, unknown> | null>(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_logs_org_idx").on(t.orgId, t.occurredAt),
    index("audit_logs_entity_idx").on(t.entity, t.entityId),
  ],
);

export const supportCases = pgTable(
  "support_cases",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    priority: text("priority").$type<TicketPriority>().notNull().default("normal"),
    status: text("status").$type<SupportCaseStatus>().notNull().default("open"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("support_cases_number_key").on(t.number)],
);

export const supportMessages = pgTable(
  "support_messages",
  {
    id: pk(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => supportCases.id, { onDelete: "cascade" }),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    authorLabel: text("author_label").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("support_messages_case_idx").on(t.caseId)],
);

export const supportAccessGrants = pgTable(
  "support_access_grants",
  {
    id: pk(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    platformUserId: uuid("platform_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("support_grants_org_idx").on(t.orgId)],
);

/* ------------------------------------------------------------------ *
 * Relations
 * ------------------------------------------------------------------ */

export const organizationsRelations = relations(organizations, ({ many, one }) => ({
  properties: many(properties),
  memberships: many(memberships),
  subscription: one(subscriptions),
}));

export const propertiesRelations = relations(properties, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [properties.orgId],
    references: [organizations.id],
  }),
  rooms: many(rooms),
  beds: many(beds),
}));

export const roomsRelations = relations(rooms, ({ one, many }) => ({
  property: one(properties, { fields: [rooms.propertyId], references: [properties.id] }),
  building: one(buildings, { fields: [rooms.buildingId], references: [buildings.id] }),
  beds: many(beds),
}));

export const bedsRelations = relations(beds, ({ one, many }) => ({
  room: one(rooms, { fields: [beds.roomId], references: [rooms.id] }),
  property: one(properties, { fields: [beds.propertyId], references: [properties.id] }),
  allocations: many(allocations),
}));

export const residentsRelations = relations(residents, ({ one, many }) => ({
  property: one(properties, { fields: [residents.propertyId], references: [properties.id] }),
  user: one(users, { fields: [residents.userId], references: [users.id] }),
  allocations: many(allocations),
  invoices: many(invoices),
  payments: many(payments),
  documents: many(residentDocuments),
  ledger: many(ledgerEntries),
  stayEvents: many(stayEvents),
}));

export const allocationsRelations = relations(allocations, ({ one }) => ({
  bed: one(beds, { fields: [allocations.bedId], references: [beds.id] }),
  resident: one(residents, { fields: [allocations.residentId], references: [residents.id] }),
}));

export const invoicesRelations = relations(invoices, ({ one, many }) => ({
  resident: one(residents, { fields: [invoices.residentId], references: [residents.id] }),
  property: one(properties, { fields: [invoices.propertyId], references: [properties.id] }),
  lines: many(invoiceLines),
  paymentAllocations: many(paymentAllocations),
}));

export const invoiceLinesRelations = relations(invoiceLines, ({ one }) => ({
  invoice: one(invoices, { fields: [invoiceLines.invoiceId], references: [invoices.id] }),
}));

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  resident: one(residents, { fields: [payments.residentId], references: [residents.id] }),
  property: one(properties, { fields: [payments.propertyId], references: [properties.id] }),
  allocations: many(paymentAllocations),
}));

export const paymentAllocationsRelations = relations(paymentAllocations, ({ one }) => ({
  payment: one(payments, { fields: [paymentAllocations.paymentId], references: [payments.id] }),
  invoice: one(invoices, { fields: [paymentAllocations.invoiceId], references: [invoices.id] }),
}));

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  resident: one(residents, { fields: [tickets.residentId], references: [residents.id] }),
  room: one(rooms, { fields: [tickets.roomId], references: [rooms.id] }),
  assignee: one(users, { fields: [tickets.assignedTo], references: [users.id] }),
  property: one(properties, { fields: [tickets.propertyId], references: [properties.id] }),
  events: many(ticketEvents),
}));

export const ticketEventsRelations = relations(ticketEvents, ({ one }) => ({
  ticket: one(tickets, { fields: [ticketEvents.ticketId], references: [tickets.id] }),
}));

export const checkoutsRelations = relations(checkouts, ({ one, many }) => ({
  resident: one(residents, { fields: [checkouts.residentId], references: [residents.id] }),
  property: one(properties, { fields: [checkouts.propertyId], references: [properties.id] }),
  deductions: many(checkoutDeductions),
  refunds: many(refunds),
}));

export const checkoutDeductionsRelations = relations(checkoutDeductions, ({ one }) => ({
  checkout: one(checkouts, {
    fields: [checkoutDeductions.checkoutId],
    references: [checkouts.id],
  }),
}));

export const membershipsRelations = relations(memberships, ({ one, many }) => ({
  user: one(users, { fields: [memberships.userId], references: [users.id] }),
  organization: one(organizations, {
    fields: [memberships.orgId],
    references: [organizations.id],
  }),
  properties: many(membershipProperties),
}));

export const membershipPropertiesRelations = relations(membershipProperties, ({ one }) => ({
  membership: one(memberships, {
    fields: [membershipProperties.membershipId],
    references: [memberships.id],
  }),
  property: one(properties, {
    fields: [membershipProperties.propertyId],
    references: [properties.id],
  }),
}));

export const importsRelations = relations(imports, ({ one, many }) => ({
  property: one(properties, { fields: [imports.propertyId], references: [properties.id] }),
  rows: many(importRows),
}));

export const importRowsRelations = relations(importRows, ({ one }) => ({
  import: one(imports, { fields: [importRows.importId], references: [imports.id] }),
}));

export const supportCasesRelations = relations(supportCases, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [supportCases.orgId],
    references: [organizations.id],
  }),
  messages: many(supportMessages),
}));

export const supportMessagesRelations = relations(supportMessages, ({ one }) => ({
  supportCase: one(supportCases, {
    fields: [supportMessages.caseId],
    references: [supportCases.id],
  }),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  organization: one(organizations, {
    fields: [subscriptions.orgId],
    references: [organizations.id],
  }),
  plan: one(plans, { fields: [subscriptions.planCode], references: [plans.code] }),
}));
