import type { RoleName } from "@/lib/domain/enums";

/**
 * Permission catalogue.
 *
 * Access is denied by default: a role holds exactly the permissions listed for
 * it below, and every service call names the permission it needs. Property
 * scope and record ownership are checked separately (see lib/auth/context.ts),
 * so holding a permission is necessary but never sufficient.
 */
export const PERMISSIONS = [
  // Organisation and inventory
  "org:read",
  "org:manage",
  "property:read",
  "property:create",
  "property:manage",
  "room:manage",
  "bed:manage",
  "bed:state",

  // Residents
  "resident:read",
  "resident:read_roster",
  "resident:create",
  "resident:update",
  "resident:verify",
  "resident:document:read",
  "resident:document:manage",
  "resident:invite",
  "import:run",

  // Allocation
  "allocation:create",
  "allocation:transfer",
  "allocation:cancel",
  "checkin:perform",

  // Finance
  "invoice:read",
  "invoice:create",
  "invoice:void",
  "billing:run",
  "payment:read",
  "payment:record",
  "payment:reverse",
  "payment:reconcile",
  "ledger:read",
  "ledger:adjust",
  "expense:read",
  "expense:manage",
  "report:finance",
  "refund:process",
  "refund:approve",

  // Checkout
  "checkout:create",
  "checkout:inspect",
  "checkout:approve",
  "checkout:complete",

  // Operations
  "ticket:create",
  "ticket:read",
  "ticket:read_assigned",
  "ticket:assign",
  "ticket:update",
  "ticket:close",
  "task:manage",
  "task:read_assigned",
  "announcement:read",
  "announcement:manage",
  "announcement:delivery:read",

  // Administration
  "staff:read",
  "staff:manage",
  "audit:read",
  "subscription:read",
  "subscription:manage",
  "support:case_manage",

  // Platform
  "platform:manage",
  "platform:support",

  // Resident and guardian self-service
  "portal:self",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const OWNER_PERMISSIONS: Permission[] = [
  "org:read",
  "org:manage",
  "property:read",
  "property:create",
  "property:manage",
  "room:manage",
  "bed:manage",
  "bed:state",
  "resident:read",
  "resident:read_roster",
  "resident:create",
  "resident:update",
  "resident:verify",
  "resident:document:read",
  "resident:document:manage",
  "resident:invite",
  "import:run",
  "allocation:create",
  "allocation:transfer",
  "allocation:cancel",
  "checkin:perform",
  "invoice:read",
  "invoice:create",
  "invoice:void",
  "billing:run",
  "payment:read",
  "payment:record",
  "payment:reverse",
  "payment:reconcile",
  "ledger:read",
  "ledger:adjust",
  "expense:read",
  "expense:manage",
  "report:finance",
  "refund:process",
  "refund:approve",
  "checkout:create",
  "checkout:inspect",
  "checkout:approve",
  "checkout:complete",
  "ticket:create",
  "ticket:read",
  "ticket:assign",
  "ticket:update",
  "ticket:close",
  "task:manage",
  "announcement:read",
  "announcement:manage",
  "announcement:delivery:read",
  "staff:read",
  "staff:manage",
  "audit:read",
  "subscription:read",
  "subscription:manage",
  "support:case_manage",
];

/**
 * Hostel administrator: runs the property day to day. Reads finance so arrivals
 * and dues can be discussed with a resident, but cannot run billing, adjust a
 * ledger or approve a refund — those stay with the accountant and owner.
 */
const HOSTEL_ADMIN_PERMISSIONS: Permission[] = [
  "org:read",
  "property:read",
  "property:manage",
  "room:manage",
  "bed:manage",
  "bed:state",
  "resident:read",
  "resident:read_roster",
  "resident:create",
  "resident:update",
  "resident:verify",
  "resident:document:read",
  "resident:document:manage",
  "resident:invite",
  "import:run",
  "allocation:create",
  "allocation:transfer",
  "allocation:cancel",
  "checkin:perform",
  "invoice:read",
  "payment:read",
  "payment:record",
  "ledger:read",
  "expense:read",
  "expense:manage",
  "checkout:create",
  "checkout:inspect",
  "ticket:create",
  "ticket:read",
  "ticket:assign",
  "ticket:update",
  "ticket:close",
  "task:manage",
  "announcement:read",
  "announcement:manage",
  "announcement:delivery:read",
  "staff:read",
  "subscription:read",
  "support:case_manage",
];

const WARDEN_PERMISSIONS: Permission[] = [
  "org:read",
  "property:read",
  "resident:read",
  "resident:read_roster",
  "bed:state",
  "allocation:create",
  "allocation:transfer",
  "checkin:perform",
  "ticket:create",
  "ticket:read",
  "ticket:assign",
  "ticket:update",
  "task:manage",
  "announcement:read",
  "announcement:manage",
  "checkout:create",
  "checkout:inspect",
];

const ACCOUNTANT_PERMISSIONS: Permission[] = [
  "org:read",
  "property:read",
  "resident:read",
  "resident:read_roster",
  "invoice:read",
  "invoice:create",
  "invoice:void",
  "billing:run",
  "payment:read",
  "payment:record",
  "payment:reverse",
  "payment:reconcile",
  "ledger:read",
  "ledger:adjust",
  "expense:read",
  "expense:manage",
  "report:finance",
  "refund:process",
  "checkout:inspect",
  "checkout:complete",
  "announcement:read",
  "subscription:read",
  "support:case_manage",
];

const MAINTENANCE_PERMISSIONS: Permission[] = [
  "ticket:read_assigned",
  "ticket:update",
  "task:read_assigned",
];

const HOUSEKEEPING_PERMISSIONS: Permission[] = [
  "property:read",
  "bed:state",
  "ticket:read_assigned",
  "ticket:update",
  "task:read_assigned",
  "announcement:read",
];

const SECURITY_PERMISSIONS: Permission[] = [
  "property:read",
  "resident:read_roster",
  "announcement:read",
];

export const ROLE_PERMISSIONS: Record<RoleName, Permission[]> = {
  platform_super_admin: ["platform:manage", "platform:support", "org:read", "subscription:manage"],
  owner: OWNER_PERMISSIONS,
  // An institution administrator runs a campus rather than the account itself:
  // same operational reach as an owner, without account-level settings.
  institution_admin: OWNER_PERMISSIONS.filter(
    (permission) => permission !== "org:manage" && permission !== "subscription:manage",
  ),
  hostel_admin: HOSTEL_ADMIN_PERMISSIONS,
  warden: WARDEN_PERMISSIONS,
  accountant: ACCOUNTANT_PERMISSIONS,
  security: SECURITY_PERMISSIONS,
  mess: ["property:read", "resident:read_roster", "announcement:read"],
  maintenance: MAINTENANCE_PERMISSIONS,
  housekeeping: HOUSEKEEPING_PERMISSIONS,
  admissions: [
    "org:read",
    "property:read",
    "resident:read",
    "resident:create",
    "resident:update",
    "resident:invite",
    "allocation:create",
    "announcement:read",
  ],
  medical_officer: ["property:read", "resident:read_roster"],
  resident: ["portal:self", "ticket:create", "announcement:read"],
  guardian: ["portal:self", "announcement:read"],
  support_operator: ["platform:support"],
};

export function permissionsForRole(role: RoleName): Set<Permission> {
  return new Set(ROLE_PERMISSIONS[role] ?? []);
}

export function roleHasPermission(role: RoleName, permission: Permission): boolean {
  return (ROLE_PERMISSIONS[role] ?? []).includes(permission);
}

/** Roles that get the management application rather than the resident portal. */
export const STAFF_ROLES: RoleName[] = [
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
];

export function isStaffRole(role: RoleName): boolean {
  return STAFF_ROLES.includes(role);
}
