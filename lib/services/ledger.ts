import { and, asc, eq, inArray, sql } from "drizzle-orm";

import type { DbHandle } from "@/lib/db/client";
import { ledgerEntries } from "@/lib/db/schema";
import type { LedgerEntryType } from "@/lib/domain/enums";
import { NotFoundError } from "@/lib/errors";

import { recordAudit } from "./audit";
import type { ServiceContext } from "./context";

export type LedgerEntry = typeof ledgerEntries.$inferSelect;

/**
 * The resident account is two append-only sub-ledgers that share one table:
 *
 *   • the operating ledger (`is_deposit = false`) holds charges, payments,
 *     discounts, late fees and corrections. Outstanding dues are
 *     debits − credits.
 *   • the deposit ledger (`is_deposit = true`) holds the refundable security
 *     deposit. Money held is credits − debits.
 *
 * Nothing is ever updated or deleted: a mistake is corrected by posting a
 * reversing entry, so the history a resident saw yesterday still reads the same
 * today (FR-09).
 */
export interface LedgerPost {
  residentId: string;
  propertyId: string;
  type: LedgerEntryType;
  description: string;
  /** Amount the resident owes (operating) or deposit released (deposit). */
  debitPaise?: number;
  /** Amount credited to the resident (operating) or deposit held (deposit). */
  creditPaise?: number;
  isDeposit?: boolean;
  sourceTable?: string;
  sourceId?: string;
  reason?: string;
  occurredAt?: Date;
}

export async function postLedgerEntry(
  ctx: ServiceContext,
  input: LedgerPost,
): Promise<LedgerEntry> {
  const debit = Math.max(Math.round(input.debitPaise ?? 0), 0);
  const credit = Math.max(Math.round(input.creditPaise ?? 0), 0);

  if (debit === 0 && credit === 0) {
    throw new Error("A ledger entry needs a non-zero debit or credit");
  }
  if (debit > 0 && credit > 0) {
    throw new Error("A ledger entry is one-sided: pass a debit or a credit, not both");
  }

  const [entry] = await ctx.db
    .insert(ledgerEntries)
    .values({
      orgId: ctx.actor.orgId,
      propertyId: input.propertyId,
      residentId: input.residentId,
      type: input.type,
      description: input.description,
      debitPaise: debit,
      creditPaise: credit,
      isDeposit: input.isDeposit ?? false,
      sourceTable: input.sourceTable ?? null,
      sourceId: input.sourceId ?? null,
      reason: input.reason ?? null,
      occurredAt: input.occurredAt ?? ctx.now,
      createdBy: ctx.actor.userId,
    })
    .returning();

  return entry;
}

export interface ResidentBalance {
  residentId: string;
  /** Positive: the resident owes money. Negative: they are in credit. */
  duesPaise: number;
  depositHeldPaise: number;
}

export async function balancesFor(
  db: DbHandle,
  residentIds: string[],
): Promise<Map<string, ResidentBalance>> {
  const result = new Map<string, ResidentBalance>();
  if (residentIds.length === 0) return result;

  const rows = await db
    .select({
      residentId: ledgerEntries.residentId,
      isDeposit: ledgerEntries.isDeposit,
      debit: sql<number>`coalesce(sum(${ledgerEntries.debitPaise}), 0)::int`,
      credit: sql<number>`coalesce(sum(${ledgerEntries.creditPaise}), 0)::int`,
    })
    .from(ledgerEntries)
    .where(inArray(ledgerEntries.residentId, residentIds))
    .groupBy(ledgerEntries.residentId, ledgerEntries.isDeposit);

  for (const residentId of residentIds) {
    result.set(residentId, { residentId, duesPaise: 0, depositHeldPaise: 0 });
  }

  for (const row of rows) {
    const entry = result.get(row.residentId);
    if (!entry) continue;
    if (row.isDeposit) {
      entry.depositHeldPaise += Number(row.credit) - Number(row.debit);
    } else {
      entry.duesPaise += Number(row.debit) - Number(row.credit);
    }
  }

  return result;
}

export async function balanceFor(db: DbHandle, residentId: string): Promise<ResidentBalance> {
  const balances = await balancesFor(db, [residentId]);
  return balances.get(residentId) ?? { residentId, duesPaise: 0, depositHeldPaise: 0 };
}

export interface LedgerRow extends LedgerEntry {
  /** Operating balance after this entry, oldest first. */
  runningPaise: number;
}

/** The resident's statement, oldest first, with a running balance. */
export async function listResidentLedger(
  db: DbHandle,
  residentId: string,
): Promise<{ rows: LedgerRow[]; duesPaise: number; depositHeldPaise: number }> {
  const entries = await db
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.residentId, residentId))
    .orderBy(asc(ledgerEntries.occurredAt), asc(ledgerEntries.createdAt));

  let running = 0;
  let deposit = 0;
  const rows: LedgerRow[] = entries.map((entry) => {
    if (entry.isDeposit) {
      deposit += entry.creditPaise - entry.debitPaise;
    } else {
      running += entry.debitPaise - entry.creditPaise;
    }
    return { ...entry, runningPaise: running };
  });

  return { rows, duesPaise: running, depositHeldPaise: deposit };
}

/**
 * Posts the mirror image of an existing entry. Used when a payment is reversed
 * or an ledger correction is approved; the original entry stays visible.
 */
export async function reverseLedgerEntry(
  ctx: ServiceContext,
  entryId: string,
  reason: string,
): Promise<LedgerEntry> {
  const [original] = await ctx.db
    .select()
    .from(ledgerEntries)
    .where(and(eq(ledgerEntries.id, entryId), eq(ledgerEntries.orgId, ctx.actor.orgId)))
    .limit(1);

  if (!original) throw new NotFoundError("That ledger entry no longer exists.");

  const [reversal] = await ctx.db
    .insert(ledgerEntries)
    .values({
      orgId: original.orgId,
      propertyId: original.propertyId,
      residentId: original.residentId,
      type: "reversal",
      description: `Reversal of: ${original.description}`,
      debitPaise: original.creditPaise,
      creditPaise: original.debitPaise,
      isDeposit: original.isDeposit,
      sourceTable: original.sourceTable,
      sourceId: original.sourceId,
      reversesEntryId: original.id,
      reason,
      occurredAt: ctx.now,
      createdBy: ctx.actor.userId,
    })
    .returning();

  await recordAudit(ctx, {
    action: "ledger.reversed",
    entity: "ledger_entry",
    entityId: reversal.id,
    propertyId: original.propertyId,
    reason,
    before: { entryId: original.id, debit: original.debitPaise, credit: original.creditPaise },
    after: { entryId: reversal.id, debit: reversal.debitPaise, credit: reversal.creditPaise },
  });

  return reversal;
}

/** Total deposit already recognised against one invoice. */
export async function depositRecognisedForInvoice(
  db: DbHandle,
  invoiceId: string,
): Promise<number> {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${ledgerEntries.creditPaise} - ${ledgerEntries.debitPaise}), 0)::int`,
    })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.isDeposit, true),
        eq(ledgerEntries.sourceTable, "invoices"),
        eq(ledgerEntries.sourceId, invoiceId),
      ),
    );
  return Number(row?.total ?? 0);
}
