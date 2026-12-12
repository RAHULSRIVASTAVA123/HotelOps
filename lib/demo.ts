/**
 * Demo account definitions.
 *
 * The seed script creates these users inside one organisation that is flagged
 * `is_demo`, which the interface labels as sample data. The password is shared
 * and public on purpose: it only ever unlocks the demo organisation.
 */

export const DEMO_ORG_SLUG = "shanti-group";
export const DEMO_PASSWORD = "demo-access-2026";

export interface DemoAccountDefinition {
  key: string;
  email: string;
  name: string;
  role:
    | "owner"
    | "hostel_admin"
    | "accountant"
    | "warden"
    | "maintenance"
    | "resident"
    | "platform_super_admin";
  label: string;
  roleLabel: string;
  description: string;
  allProperties: boolean;
}

export const DEMO_ACCOUNTS: DemoAccountDefinition[] = [
  {
    key: "owner",
    email: "owner@demo.hostelops.app",
    name: "Meera Khanna",
    role: "owner",
    label: "Owner — full access",
    roleLabel: "Owner",
    description: "Two properties, finance, staff, plan and audit trail.",
    allProperties: true,
  },
  {
    key: "admin",
    email: "admin@demo.hostelops.app",
    name: "Devansh Rao",
    role: "hostel_admin",
    label: "Hostel administrator",
    roleLabel: "Admin",
    description: "Arrivals, allocation, residents and complaints at one property.",
    allProperties: false,
  },
  {
    key: "accountant",
    email: "accounts@demo.hostelops.app",
    name: "Priya Nandan",
    role: "accountant",
    label: "Accountant",
    roleLabel: "Finance",
    description: "Billing runs, receipts, reconciliation and settlements.",
    allProperties: true,
  },
  {
    key: "warden",
    email: "warden@demo.hostelops.app",
    name: "Harpreet Kaur",
    role: "warden",
    label: "Warden",
    roleLabel: "Warden",
    description: "Roster, transfers and complaints — no finance access.",
    allProperties: false,
  },
  {
    key: "maintenance",
    email: "maintenance@demo.hostelops.app",
    name: "Imran Shaikh",
    role: "maintenance",
    label: "Maintenance staff",
    roleLabel: "Repairs",
    description: "Only the jobs assigned to them, with no resident records.",
    allProperties: false,
  },
  {
    key: "resident",
    email: "resident@demo.hostelops.app",
    name: "Aarav Mehta",
    role: "resident",
    label: "Resident portal",
    roleLabel: "Resident",
    description: "Own room, dues, receipts, documents and complaints.",
    allProperties: false,
  },
  {
    key: "platform",
    email: "platform@demo.hostelops.app",
    name: "Nikhil Verma",
    role: "platform_super_admin",
    label: "Platform administrator",
    roleLabel: "Platform",
    description: "Accounts, plans, support queue and audited support access.",
    allProperties: false,
  },
];
