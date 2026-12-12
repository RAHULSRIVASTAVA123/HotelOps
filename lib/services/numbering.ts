import { sql } from "drizzle-orm";

import type { DbHandle } from "@/lib/db/client";

/**
 * Hands out the next value for a counter.
 *
 * The UPSERT ... RETURNING runs as one statement, so two concurrent billing
 * runs or two staff members saving a receipt at the same moment always receive
 * different numbers.
 */
export async function nextCounterValue(
  db: DbHandle,
  orgId: string,
  scope: string,
): Promise<number> {
  const result = await db.execute(sql`
    INSERT INTO counters (org_id, scope, value)
    VALUES (${orgId}, ${scope}, 1)
    ON CONFLICT (org_id, scope) DO UPDATE SET value = counters.value + 1
    RETURNING value
  `);

  const rows = Array.isArray(result)
    ? (result as { value: number | string }[])
    : ((result as { rows: { value: number | string }[] }).rows ?? []);

  const value = rows[0]?.value;
  if (value === undefined) throw new Error(`Could not allocate a number for ${scope}`);
  return Number(value);
}

function pad(value: number, width = 4): string {
  return String(value).padStart(width, "0");
}

export async function nextResidentCode(db: DbHandle, orgId: string): Promise<string> {
  return `R-${pad(await nextCounterValue(db, orgId, "resident"))}`;
}

export async function nextInvoiceNumber(
  db: DbHandle,
  orgId: string,
  financialYear: string,
): Promise<string> {
  const value = await nextCounterValue(db, orgId, `invoice:${financialYear}`);
  return `INV-${financialYear}-${pad(value)}`;
}

export async function nextReceiptNumber(
  db: DbHandle,
  orgId: string,
  financialYear: string,
): Promise<string> {
  const value = await nextCounterValue(db, orgId, `receipt:${financialYear}`);
  return `RCP-${financialYear}-${pad(value)}`;
}

export async function nextTicketNumber(db: DbHandle, orgId: string): Promise<string> {
  return `TKT-${pad(await nextCounterValue(db, orgId, "ticket"))}`;
}

export async function nextSupportCaseNumber(db: DbHandle, orgId: string): Promise<string> {
  const value = await nextCounterValue(db, orgId, "support");
  // Support case numbers are unique across the platform, so the organisation id
  // fragment keeps two accounts from colliding on "SUP-0001".
  return `SUP-${orgId.slice(0, 4).toUpperCase()}-${pad(value)}`;
}

/**
 * Indian financial year label for the date, e.g. 2026-27 for any date from
 * 1 April 2026 to 31 March 2027. Invoice numbering restarts each year.
 */
export function financialYearFor(isoDate: string): string {
  const [year, month] = isoDate.split("-").map(Number);
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}
