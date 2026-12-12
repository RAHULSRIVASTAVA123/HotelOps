/**
 * Single source of truth for the status vocabularies used across the product.
 * Every value here is mirrored by a CHECK constraint in the SQL migrations, so
 * an invalid write fails in the database as well as in the service layer.
 */

export const ORG_MODES = ["pg", "private_hostel", "college", "school", "enterprise"] as const;
export type OrgMode = (typeof ORG_MODES)[number];

export const ORG_MODE_LABELS: Record<OrgMode, string> = {
  pg: "Paying guest / co-living",
  private_hostel: "Private hostel",
  college: "College hostel",
  school: "School boarding",
  enterprise: "Enterprise accommodation",
};

export const SUBSCRIPTION_STATUSES = ["trialing", "active", "grace", "suspended", "closed"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const ROLE_NAMES = [
  "platform_super_admin",
  "owner",
  "institution_admin",
  "hostel_admin",
  "warden",
  "accountant",
  "security",
  "mess",
  "maintenance",
  "housekeeping",
  "admissions",
  "medical_officer",
  "resident",
  "guardian",
  "support_operator",
] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

export const ROLE_LABELS: Record<RoleName, string> = {
  platform_super_admin: "Platform super admin",
  owner: "Hostel owner",
  institution_admin: "Institution administrator",
  hostel_admin: "Hostel administrator",
  warden: "Warden",
  accountant: "Accountant",
  security: "Security staff",
  mess: "Mess staff",
  maintenance: "Maintenance staff",
  housekeeping: "Housekeeping staff",
  admissions: "Admissions officer",
  medical_officer: "Medical / safeguarding officer",
  resident: "Resident",
  guardian: "Parent / guardian",
  support_operator: "Support operator",
};

/** Roles an owner can invite from the staff screen in this release. */
export const INVITABLE_ROLES: RoleName[] = [
  "owner",
  "hostel_admin",
  "accountant",
  "warden",
  "maintenance",
  "housekeeping",
  "security",
];

export const BILLING_CYCLES = ["monthly", "quarterly", "annual", "semester"] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  annual: "Annual",
  semester: "Semester (6 months)",
};

export const BILLING_CYCLE_MONTHS: Record<BillingCycle, number> = {
  monthly: 1,
  quarterly: 3,
  annual: 12,
  semester: 6,
};

export const ROOM_STATUSES = ["active", "maintenance", "archived"] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

/**
 * Bed states. `vacant` is the only sellable state; `cleaning`, `maintenance`
 * and `blocked` are physically present but not sellable (FR-02, FR-16).
 */
export const BED_STATES = ["vacant", "reserved", "occupied", "cleaning", "maintenance", "blocked"] as const;
export type BedState = (typeof BED_STATES)[number];

export const BED_STATE_LABELS: Record<BedState, string> = {
  vacant: "Vacant",
  reserved: "Reserved",
  occupied: "Occupied",
  cleaning: "Cleaning",
  maintenance: "Maintenance",
  blocked: "Blocked",
};

export const SELLABLE_BED_STATES: BedState[] = ["vacant"];
export const UNSELLABLE_BED_STATES: BedState[] = ["cleaning", "maintenance", "blocked"];

export const RESIDENT_STATUSES = [
  "onboarding",
  "reserved",
  "active",
  "notice",
  "checked_out",
  "rejected",
] as const;
export type ResidentStatus = (typeof RESIDENT_STATUSES)[number];

export const RESIDENT_STATUS_LABELS: Record<ResidentStatus, string> = {
  onboarding: "Onboarding",
  reserved: "Reserved",
  active: "In residence",
  notice: "On notice",
  checked_out: "Checked out",
  rejected: "Rejected",
};

export const VERIFICATION_STATUSES = ["pending", "verified", "failed", "not_required"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const DOCUMENT_KINDS = ["identity", "agreement", "photo", "payment_proof", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  identity: "Identity document",
  agreement: "Signed agreement",
  photo: "Photograph",
  payment_proof: "Payment proof",
  other: "Other",
};

export const ALLOCATION_STATUSES = ["reserved", "active", "closed", "cancelled"] as const;
export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];

/** Allocation states that hold a bed and therefore block a second allocation. */
export const HOLDING_ALLOCATION_STATUSES: AllocationStatus[] = ["reserved", "active"];

export const STAY_EVENT_TYPES = [
  "profile_created",
  "documents_submitted",
  "verification_updated",
  "bed_reserved",
  "hold_released",
  "checked_in",
  "transferred",
  "notice_given",
  "notice_cancelled",
  "checked_out",
  "imported",
  "portal_invited",
] as const;
export type StayEventType = (typeof STAY_EVENT_TYPES)[number];

export const STAY_EVENT_LABELS: Record<StayEventType, string> = {
  profile_created: "Profile created",
  documents_submitted: "Documents submitted",
  verification_updated: "Verification updated",
  bed_reserved: "Bed reserved",
  hold_released: "Hold released",
  checked_in: "Checked in",
  transferred: "Transferred",
  notice_given: "Notice given",
  notice_cancelled: "Notice cancelled",
  checked_out: "Checked out",
  imported: "Imported from spreadsheet",
  portal_invited: "Portal invitation sent",
};

export const INVOICE_STATUSES = ["draft", "issued", "part_paid", "paid", "void"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: "Draft",
  issued: "Issued",
  part_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
};

export const INVOICE_LINE_KINDS = [
  "rent",
  "deposit",
  "utility",
  "service",
  "late_fee",
  "discount",
  "opening_balance",
  "other",
] as const;
export type InvoiceLineKind = (typeof INVOICE_LINE_KINDS)[number];

export const PAYMENT_METHODS = ["cash", "upi", "bank_transfer", "card", "cheque", "online"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  upi: "UPI",
  bank_transfer: "Bank transfer",
  card: "Card",
  cheque: "Cheque",
  online: "Online (gateway)",
};

/** Methods a staff member records by hand; `online` only arrives from the gateway. */
export const OFFLINE_PAYMENT_METHODS: PaymentMethod[] = ["cash", "upi", "bank_transfer", "cheque", "card"];

export const PAYMENT_STATUSES = ["pending", "succeeded", "failed", "reversed"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: "Pending",
  succeeded: "Succeeded",
  failed: "Failed",
  reversed: "Reversed",
};

export const LEDGER_ENTRY_TYPES = [
  "charge",
  "payment",
  "late_fee",
  "discount",
  "deposit_in",
  "deposit_out",
  "refund",
  "adjustment",
  "write_off",
  "opening_balance",
  "reversal",
] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

export const LEDGER_ENTRY_LABELS: Record<LedgerEntryType, string> = {
  charge: "Charge",
  payment: "Payment",
  late_fee: "Late fee",
  discount: "Discount",
  deposit_in: "Deposit received",
  deposit_out: "Deposit applied",
  refund: "Refund",
  adjustment: "Adjustment",
  write_off: "Write-off",
  opening_balance: "Opening balance",
  reversal: "Reversal",
};

export const EXPENSE_CATEGORIES = [
  "salary",
  "utilities",
  "maintenance",
  "groceries",
  "housekeeping",
  "rent",
  "compliance",
  "other",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  salary: "Salaries",
  utilities: "Utilities",
  maintenance: "Maintenance",
  groceries: "Groceries / mess",
  housekeeping: "Housekeeping",
  rent: "Property rent / lease",
  compliance: "Compliance and licences",
  other: "Other",
};

export const CHECKOUT_STATUSES = [
  "notice",
  "inspected",
  "disputed",
  "approved",
  "completed",
  "cancelled",
] as const;
export type CheckoutStatus = (typeof CHECKOUT_STATUSES)[number];

export const CHECKOUT_STATUS_LABELS: Record<CheckoutStatus, string> = {
  notice: "Notice given",
  inspected: "Inspected",
  disputed: "Disputed",
  approved: "Settlement approved",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const TICKET_CATEGORIES = [
  "electrical",
  "plumbing",
  "furniture",
  "cleaning",
  "internet",
  "appliance",
  "safety",
  "other",
] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  electrical: "Electrical",
  plumbing: "Plumbing",
  furniture: "Furniture",
  cleaning: "Cleaning",
  internet: "Internet",
  appliance: "Appliance",
  safety: "Safety",
  other: "Other",
};

export const TICKET_PRIORITIES = ["low", "normal", "high", "emergency"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const TICKET_PRIORITY_LABELS: Record<TicketPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  emergency: "Emergency",
};

/** Response targets in hours, used to compute the SLA due time on a ticket. */
export const TICKET_SLA_HOURS: Record<TicketPriority, number> = {
  low: 120,
  normal: 72,
  high: 24,
  emergency: 2,
};

export const TICKET_STATUSES = [
  "open",
  "assigned",
  "in_progress",
  "resolved",
  "closed",
  "reopened",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open",
  assigned: "Assigned",
  in_progress: "In progress",
  resolved: "Resolved",
  closed: "Closed",
  reopened: "Reopened",
};

export const OPEN_TICKET_STATUSES: TicketStatus[] = ["open", "assigned", "in_progress", "reopened"];

export const TASK_STATUSES = ["open", "in_progress", "done", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const ANNOUNCEMENT_STATUSES = ["draft", "scheduled", "sent", "cancelled"] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

export const NOTIFICATION_CHANNELS = ["in_app", "email", "whatsapp"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_CHANNEL_LABELS: Record<NotificationChannel, string> = {
  in_app: "In-app",
  email: "Email",
  whatsapp: "WhatsApp",
};

export const NOTIFICATION_STATUSES = ["queued", "sent", "failed", "suppressed"] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const IMPORT_STATUSES = ["staged", "applied", "failed", "discarded"] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export const SUPPORT_CASE_STATUSES = ["open", "in_progress", "waiting", "resolved", "closed"] as const;
export type SupportCaseStatus = (typeof SUPPORT_CASE_STATUSES)[number];

export const SUPPORT_CASE_STATUS_LABELS: Record<SupportCaseStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  waiting: "Waiting on customer",
  resolved: "Resolved",
  closed: "Closed",
};
