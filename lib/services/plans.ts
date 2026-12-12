import { asc, eq } from "drizzle-orm";

import type { DbHandle } from "@/lib/db/client";
import { plans } from "@/lib/db/schema";

export type Plan = typeof plans.$inferSelect;

export async function listPlans(db: DbHandle): Promise<Plan[]> {
  return db.select().from(plans).orderBy(asc(plans.sortOrder));
}

export async function getPlan(db: DbHandle, code: string): Promise<Plan | null> {
  const [plan] = await db.select().from(plans).where(eq(plans.code, code)).limit(1);
  return plan ?? null;
}

export const FEATURE_LABELS: Record<string, string> = {
  core_records: "Rooms, beds and resident records",
  rent_tracking: "Rent and dues tracking",
  maintenance: "Maintenance and complaints",
  exports: "CSV and PDF exports",
  billing: "Automated billing cycles",
  resident_portal: "Resident portal",
  online_payments: "Online payment collection",
  staff_roles: "Staff roles and permissions",
  utility_billing: "Utility and extra charges",
  reporting: "Operational reporting",
  portfolio_reports: "Portfolio reporting",
  approvals: "Settlement approvals",
  priority_support: "Priority support",
  integrations: "Integrations and API access",
  training: "Onboarding and training",
};

export function featureLabel(feature: string): string {
  return FEATURE_LABELS[feature] ?? feature.replace(/_/g, " ");
}
