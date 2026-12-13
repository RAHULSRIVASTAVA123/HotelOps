import type { Permission } from "@/lib/auth/permissions";

/**
 * Navigation is data, not markup: each entry names the permission that reveals
 * it, so a role only ever sees sections it can actually open. The icon key is
 * resolved in the client shell, which keeps this file serialisable.
 */
export interface NavEntry {
  key: string;
  label: string;
  href: string;
  icon: string;
  /** Any one of these permissions is enough to see the entry. */
  permissions: Permission[];
  section: "operations" | "finance" | "administration";
  /** Exact match only — used for the overview link. */
  exact?: boolean;
}

export const APP_NAV: NavEntry[] = [
  {
    key: "overview",
    label: "Overview",
    href: "/app",
    icon: "gauge",
    permissions: ["property:read", "ticket:read_assigned"],
    section: "operations",
    exact: true,
  },
  {
    key: "rooms",
    label: "Rooms & beds",
    href: "/app/rooms",
    icon: "bed",
    permissions: ["property:read"],
    section: "operations",
  },
  {
    key: "residents",
    label: "Residents",
    href: "/app/residents",
    icon: "users",
    permissions: ["resident:read"],
    section: "operations",
  },
  {
    key: "maintenance",
    label: "Maintenance",
    href: "/app/maintenance",
    icon: "wrench",
    permissions: ["ticket:read", "ticket:read_assigned"],
    section: "operations",
  },
  {
    key: "announcements",
    label: "Announcements",
    href: "/app/announcements",
    icon: "megaphone",
    permissions: ["announcement:read"],
    section: "operations",
  },
  {
    key: "checkouts",
    label: "Notices & checkout",
    href: "/app/checkouts",
    icon: "logout",
    permissions: ["checkout:create", "checkout:inspect", "checkout:complete"],
    section: "operations",
  },
  {
    key: "invoices",
    label: "Invoices",
    href: "/app/finance/invoices",
    icon: "receipt",
    permissions: ["invoice:read"],
    section: "finance",
  },
  {
    key: "payments",
    label: "Payments",
    href: "/app/finance/payments",
    icon: "rupee",
    permissions: ["payment:read"],
    section: "finance",
  },
  {
    key: "expenses",
    label: "Expenses",
    href: "/app/finance/expenses",
    icon: "wallet",
    permissions: ["expense:read"],
    section: "finance",
  },
  {
    key: "reconciliation",
    label: "Reconciliation",
    href: "/app/finance/reconciliation",
    icon: "scale",
    permissions: ["payment:reconcile"],
    section: "finance",
  },
  {
    key: "reports",
    label: "Reports",
    href: "/app/reports",
    icon: "chart",
    permissions: ["report:finance"],
    section: "finance",
  },
  {
    key: "staff",
    label: "Staff & access",
    href: "/app/staff",
    icon: "shield",
    permissions: ["staff:read"],
    section: "administration",
  },
  {
    key: "import",
    label: "Import data",
    href: "/app/import",
    icon: "upload",
    permissions: ["import:run"],
    section: "administration",
  },
  {
    key: "settings",
    label: "Settings",
    href: "/app/settings",
    icon: "settings",
    // Everyone reaches their own account from the user menu; this entry is for
    // the people who can actually change something here.
    permissions: ["property:manage", "subscription:read", "audit:read"],
    section: "administration",
  },
  {
    key: "support",
    label: "Support",
    href: "/app/support",
    icon: "lifebuoy",
    permissions: ["support:case_manage"],
    section: "administration",
  },
];

export const SECTION_LABELS: Record<NavEntry["section"], string> = {
  operations: "Operations",
  finance: "Finance",
  administration: "Administration",
};

export function visibleNav(permissions: Set<string>): NavEntry[] {
  return APP_NAV.filter((entry) =>
    entry.permissions.some((permission) => permissions.has(permission)),
  );
}
