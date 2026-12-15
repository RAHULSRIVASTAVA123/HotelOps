import { and, asc, count, desc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import type { DbHandle } from "@/lib/db/client";
import {
  allocations,
  beds,
  billingRuns,
  invoiceLines,
  invoices,
  organizations,
  paymentAllocations,
  payments,
  properties,
  residents,
  rooms,
} from "@/lib/db/schema";
import {
  computeLateFee,
  prorateRent,
  resolveCycle,
  type CyclePeriod,
} from "@/lib/domain/billing";
import { addDays, maxDate, type IsoDate } from "@/lib/domain/dates";
import {
  INVOICE_LINE_KINDS,
  type BillingCycle,
  type InvoiceLineKind,
  type InvoiceStatus,
} from "@/lib/domain/enums";
import { parseAmountToPaise, sumPaise } from "@/lib/domain/money";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

import { fieldErrorsFrom } from "./accounts";
import { allocationSegments } from "./allocations";
import { recordAudit } from "./audit";
import {
  assertProperty,
  contextToday,
  requirePerm,
  withTransaction,
  type ServiceContext,
} from "./context";
import { isUniqueViolation } from "./db-errors";
import { postLedgerEntry } from "./ledger";
import { financialYearFor, nextInvoiceNumber } from "./numbering";

export type Invoice = typeof invoices.$inferSelect;
export type InvoiceLine = typeof invoiceLines.$inferSelect;

export interface DraftLine {
  kind: InvoiceLineKind;
  description: string;
  quantity?: number;
  unitPaise: number;
  meta?: Record<string, unknown>;
}

export interface InvoiceTotals {
  subtotalPaise: number;
  discountPaise: number;
  lateFeePaise: number;
  totalPaise: number;
}

/**
 * Adds up a draft invoice. Discounts are held as negative lines but reported as
 * a positive discount figure, which is how they are shown on the document.
 */
export function totalsFor(lines: DraftLine[]): InvoiceTotals {
  let subtotal = 0;
  let discount = 0;
  let lateFee = 0;

  for (const line of lines) {
    const amount = (line.quantity ?? 1) * line.unitPaise;
    if (line.kind === "discount") discount += Math.abs(amount);
    else if (line.kind === "late_fee") lateFee += amount;
    else subtotal += amount;
  }

  return {
    subtotalPaise: subtotal,
    discountPaise: discount,
    lateFeePaise: lateFee,
    totalPaise: subtotal - discount + lateFee,
  };
}

async function insertInvoice(
  ctx: ServiceContext,
  params: {
    residentId: string;
    propertyId: string;
    cycleKey: string;
    periodStart: IsoDate | null;
    periodEnd: IsoDate | null;
    issueDate: IsoDate;
    dueDate: IsoDate;
    lines: DraftLine[];
    notes?: string | null;
    billingRunId?: string | null;
  },
): Promise<Invoice> {
  const totals = totalsFor(params.lines);
  const number = await nextInvoiceNumber(
    ctx.db,
    ctx.actor.orgId,
    financialYearFor(params.issueDate),
  );

  const [invoice] = await ctx.db
    .insert(invoices)
    .values({
      orgId: ctx.actor.orgId,
      propertyId: params.propertyId,
      residentId: params.residentId,
      number,
      cycleKey: params.cycleKey,
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
      issueDate: params.issueDate,
      dueDate: params.dueDate,
      status: "issued",
      subtotalPaise: totals.subtotalPaise,
      discountPaise: totals.discountPaise,
      lateFeePaise: totals.lateFeePaise,
      totalPaise: totals.totalPaise,
      notes: params.notes ?? null,
      billingRunId: params.billingRunId ?? null,
      createdBy: ctx.actor.userId,
    })
    .returning();

  await ctx.db.insert(invoiceLines).values(
    params.lines.map((line) => ({
      invoiceId: invoice.id,
      kind: line.kind,
      description: line.description,
      quantity: line.quantity ?? 1,
      unitPaise: line.kind === "discount" ? -Math.abs(line.unitPaise) : line.unitPaise,
      amountPaise:
        (line.quantity ?? 1) *
        (line.kind === "discount" ? -Math.abs(line.unitPaise) : line.unitPaise),
      meta: line.meta ?? {},
    })),
  );

  // The charge reaches the resident ledger as one debit for the invoice total,
  // so the statement and the invoice list can never disagree.
  await postLedgerEntry(ctx, {
    residentId: params.residentId,
    propertyId: params.propertyId,
    type: "charge",
    description: `Invoice ${number}`,
    debitPaise: totals.totalPaise,
    sourceTable: "invoices",
    sourceId: invoice.id,
    occurredAt: ctx.now,
  });

  return invoice;
}

export interface BillingRunOptions {
  propertyId: string;
  /** Any date inside the period to bill; defaults to today. */
  reference?: IsoDate;
  /** Preview only: nothing is written. */
  dryRun?: boolean;
}

export interface BillingRunLine {
  residentId: string;
  residentName: string;
  residentCode: string;
  cycleKey: string;
  totalPaise: number;
  status: "created" | "skipped" | "no_charge";
  reason?: string;
  invoiceId?: string;
  invoiceNumber?: string;
}

export interface BillingRunResult {
  propertyId: string;
  period: CyclePeriod;
  created: number;
  skipped: number;
  totalPaise: number;
  dryRun: boolean;
  lines: BillingRunLine[];
  runId?: string;
}

/**
 * Generates the invoices for one billing period (FR-07).
 *
 * Safe to run as often as you like: the partial unique index on
 * (resident, cycle) means an invoice already issued for the period is reported
 * as skipped instead of duplicated. Rent is prorated from the allocation
 * history, so a mid-period move-in or transfer bills exactly the days held.
 */
export async function runBillingCycle(
  ctx: ServiceContext,
  options: BillingRunOptions,
): Promise<BillingRunResult> {
  requirePerm(ctx, "billing:run");
  assertProperty(ctx, options.propertyId);

  const [property] = await ctx.db
    .select()
    .from(properties)
    .where(and(eq(properties.id, options.propertyId), eq(properties.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!property) throw new NotFoundError("That property no longer exists.");

  const reference = options.reference ?? contextToday(ctx);
  const period = resolveCycle({
    cycle: property.billingCycle,
    anchorDay: property.billingAnchorDay,
    reference,
    graceDays: property.graceDays,
  });

  const residentRows = await ctx.db
    .select({
      id: residents.id,
      name: residents.name,
      code: residents.code,
      rentPaise: residents.rentPaise,
      depositPaise: residents.depositPaise,
      billingCycle: residents.billingCycle,
      joinedAt: residents.joinedAt,
      status: residents.status,
    })
    .from(residents)
    .where(
      and(
        eq(residents.propertyId, options.propertyId),
        inArray(residents.status, ["active", "notice"]),
      ),
    )
    .orderBy(asc(residents.name));

  const lines: BillingRunLine[] = [];
  let created = 0;
  let skipped = 0;
  let totalPaise = 0;

  const run = async (ctxForRun: ServiceContext, runId: string | null) => {
    for (const resident of residentRows) {
      const residentPeriod =
        resident.billingCycle === property.billingCycle
          ? period
          : resolveCycle({
              cycle: resident.billingCycle as BillingCycle,
              anchorDay: property.billingAnchorDay,
              reference,
              graceDays: property.graceDays,
            });

      const [existing] = await ctxForRun.db
        .select({ id: invoices.id, number: invoices.number, totalPaise: invoices.totalPaise })
        .from(invoices)
        .where(
          and(
            eq(invoices.residentId, resident.id),
            eq(invoices.cycleKey, residentPeriod.cycleKey),
            ne(invoices.status, "void"),
          ),
        )
        .limit(1);

      if (existing) {
        skipped += 1;
        lines.push({
          residentId: resident.id,
          residentName: resident.name,
          residentCode: resident.code,
          cycleKey: residentPeriod.cycleKey,
          totalPaise: existing.totalPaise,
          status: "skipped",
          reason: `Invoice ${existing.number} already covers this period`,
          invoiceId: existing.id,
          invoiceNumber: existing.number,
        });
        continue;
      }

      const segments = await allocationSegments(
        ctxForRun.db,
        resident.id,
        residentPeriod.periodStart,
        residentPeriod.periodEnd,
      );

      const draft: DraftLine[] = [];

      if (segments.length === 0) {
        // No allocation covering the period: a resident who has not moved in
        // yet, or who left before it started. Nothing to charge.
        lines.push({
          residentId: resident.id,
          residentName: resident.name,
          residentCode: resident.code,
          cycleKey: residentPeriod.cycleKey,
          totalPaise: 0,
          status: "no_charge",
          reason: "No bed held during this period",
        });
        continue;
      }

      for (const segment of segments) {
        const proration = prorateRent({
          rentPaise: segment.rentPaise || resident.rentPaise,
          periodStart: residentPeriod.periodStart,
          periodEnd: residentPeriod.periodEnd,
          occupancyStart: segment.startDate,
          occupancyEnd: segment.endDate,
        });
        if (proration.amountPaise === 0) continue;

        draft.push({
          kind: "rent",
          description: proration.isFullPeriod
            ? `Rent for ${residentPeriod.label}`
            : `Rent ${proration.from} to ${proration.to} (${proration.chargedDays}/${proration.periodDays} days)`,
          unitPaise: proration.amountPaise,
          meta: {
            chargedDays: proration.chargedDays,
            periodDays: proration.periodDays,
            bedId: segment.bedId,
            monthlyRentPaise: segment.rentPaise,
          },
        });
      }

      // The security deposit is charged once per stay, on the first invoice.
      if (resident.depositPaise > 0) {
        const [chargedDeposit] = await ctxForRun.db
          .select({ total: count() })
          .from(invoiceLines)
          .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
          .where(
            and(
              eq(invoices.residentId, resident.id),
              eq(invoiceLines.kind, "deposit"),
              ne(invoices.status, "void"),
            ),
          );
        if (Number(chargedDeposit.total) === 0) {
          draft.push({
            kind: "deposit",
            description: "Refundable security deposit",
            unitPaise: resident.depositPaise,
          });
        }
      }

      if (draft.length === 0) {
        lines.push({
          residentId: resident.id,
          residentName: resident.name,
          residentCode: resident.code,
          cycleKey: residentPeriod.cycleKey,
          totalPaise: 0,
          status: "no_charge",
          reason: "Nothing chargeable for this period",
        });
        continue;
      }

      const totals = totalsFor(draft);

      if (options.dryRun) {
        created += 1;
        totalPaise += totals.totalPaise;
        lines.push({
          residentId: resident.id,
          residentName: resident.name,
          residentCode: resident.code,
          cycleKey: residentPeriod.cycleKey,
          totalPaise: totals.totalPaise,
          status: "created",
        });
        continue;
      }

      try {
        const invoice = await insertInvoice(ctxForRun, {
          residentId: resident.id,
          propertyId: options.propertyId,
          cycleKey: residentPeriod.cycleKey,
          periodStart: residentPeriod.periodStart,
          periodEnd: residentPeriod.periodEnd,
          issueDate: residentPeriod.issueDate,
          dueDate: maxDate(
            residentPeriod.dueDate,
            addDays(
              segments.reduce(
                (earliest, segment) =>
                  segment.startDate < earliest ? segment.startDate : earliest,
                segments[0].startDate,
              ),
              property.graceDays,
            ),
          ),
          lines: draft,
          billingRunId: runId,
        });

        created += 1;
        totalPaise += invoice.totalPaise;
        lines.push({
          residentId: resident.id,
          residentName: resident.name,
          residentCode: resident.code,
          cycleKey: residentPeriod.cycleKey,
          totalPaise: invoice.totalPaise,
          status: "created",
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
        });
      } catch (error) {
        // Another run got there first; treat it as a skip rather than failing
        // the whole batch.
        if (isUniqueViolation(error, "invoices_one_live_per_cycle")) {
          skipped += 1;
          lines.push({
            residentId: resident.id,
            residentName: resident.name,
            residentCode: resident.code,
            cycleKey: residentPeriod.cycleKey,
            totalPaise: 0,
            status: "skipped",
            reason: "Another run issued this invoice at the same moment",
          });
          continue;
        }
        throw error;
      }
    }
  };

  if (options.dryRun) {
    await run(ctx, null);
    return {
      propertyId: options.propertyId,
      period,
      created,
      skipped,
      totalPaise,
      dryRun: true,
      lines,
    };
  }

  const runId = await withTransaction(ctx, async (tx) => {
    const [runRow] = await tx.db
      .insert(billingRuns)
      .values({
        orgId: ctx.actor.orgId,
        propertyId: options.propertyId,
        cycleKey: period.cycleKey,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        runBy: ctx.actor.userId,
      })
      .returning({ id: billingRuns.id });

    await run(tx, runRow.id);

    await tx.db
      .update(billingRuns)
      .set({
        invoicesCreated: created,
        invoicesSkipped: skipped,
        totalPaise,
        report: { lines },
      })
      .where(eq(billingRuns.id, runRow.id));

    await recordAudit(tx, {
      action: "billing.run",
      entity: "billing_run",
      entityId: runRow.id,
      propertyId: options.propertyId,
      after: { cycleKey: period.cycleKey, created, skipped, totalPaise },
    });

    return runRow.id;
  });

  return {
    propertyId: options.propertyId,
    period,
    created,
    skipped,
    totalPaise,
    dryRun: false,
    lines,
    runId,
  };
}

export interface LateFeeResult {
  applied: number;
  totalPaise: number;
  invoices: { invoiceId: string; number: string; feePaise: number }[];
}

/**
 * Charges the late fee on invoices that are past their due date (FR-07).
 *
 * One fee per invoice: an invoice that already carries a late-fee line is left
 * alone, so running this daily does not keep adding charges.
 */
export async function applyLateFees(
  ctx: ServiceContext,
  propertyId: string,
  asOf?: IsoDate,
): Promise<LateFeeResult> {
  requirePerm(ctx, "billing:run");
  assertProperty(ctx, propertyId);

  const [property] = await ctx.db
    .select()
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  if (!property) throw new NotFoundError("That property no longer exists.");

  if (property.lateFeePaise === 0 && property.lateFeePercentBps === 0) {
    return { applied: 0, totalPaise: 0, invoices: [] };
  }

  const today = asOf ?? contextToday(ctx);

  const candidates = await ctx.db
    .select({
      id: invoices.id,
      number: invoices.number,
      residentId: invoices.residentId,
      dueDate: invoices.dueDate,
      totalPaise: invoices.totalPaise,
      paidPaise: invoices.paidPaise,
      lateFeePaise: invoices.lateFeePaise,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.propertyId, propertyId),
        inArray(invoices.status, ["issued", "part_paid"]),
        lte(invoices.dueDate, today),
        eq(invoices.lateFeePaise, 0),
      ),
    );

  const result: LateFeeResult = { applied: 0, totalPaise: 0, invoices: [] };
  if (candidates.length === 0) return result;

  await withTransaction(ctx, async (tx) => {
    for (const invoice of candidates) {
      const outstanding = invoice.totalPaise - invoice.paidPaise;
      const fee = computeLateFee({
        outstandingPaise: outstanding,
        dueDate: invoice.dueDate,
        asOf: today,
        flatPaise: property.lateFeePaise,
        percentBps: property.lateFeePercentBps,
      });
      if (fee <= 0) continue;

      await tx.db.insert(invoiceLines).values({
        invoiceId: invoice.id,
        kind: "late_fee",
        description: `Late fee (due ${invoice.dueDate})`,
        quantity: 1,
        unitPaise: fee,
        amountPaise: fee,
        meta: { appliedOn: today },
      });

      await tx.db
        .update(invoices)
        .set({ lateFeePaise: fee, totalPaise: invoice.totalPaise + fee })
        .where(eq(invoices.id, invoice.id));

      await postLedgerEntry(tx, {
        residentId: invoice.residentId,
        propertyId,
        type: "late_fee",
        description: `Late fee on invoice ${invoice.number}`,
        debitPaise: fee,
        sourceTable: "invoices",
        sourceId: invoice.id,
      });

      await recordAudit(tx, {
        action: "invoice.late_fee_applied",
        entity: "invoice",
        entityId: invoice.id,
        propertyId,
        after: { feePaise: fee, asOf: today },
      });

      result.applied += 1;
      result.totalPaise += fee;
      result.invoices.push({ invoiceId: invoice.id, number: invoice.number, feePaise: fee });
    }
  });

  return result;
}

const lineSchema = z.object({
  kind: z.enum(INVOICE_LINE_KINDS),
  description: z.string().trim().min(2, "Describe the charge").max(160),
  amount: z
    .string()
    .trim()
    .transform((value) => parseAmountToPaise(value))
    .refine((value): value is number => value !== null && value > 0, "Enter an amount"),
});

export const adhocInvoiceSchema = z.object({
  residentId: z.string().uuid(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a due date"),
  notes: z.string().trim().max(300).optional().or(z.literal("")),
  lines: z.array(lineSchema).min(1, "Add at least one line"),
});

export type AdhocInvoiceInput = z.input<typeof adhocInvoiceSchema>;

/**
 * One-off invoice for utilities, damages or any extra charge (FR-07, FR-24).
 * It gets its own cycle key so it can never collide with a monthly run.
 */
export async function createAdhocInvoice(
  ctx: ServiceContext,
  input: AdhocInvoiceInput,
): Promise<Invoice> {
  requirePerm(ctx, "invoice:create");

  const parsed = adhocInvoiceSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const [resident] = await ctx.db
    .select({ id: residents.id, propertyId: residents.propertyId, name: residents.name })
    .from(residents)
    .where(and(eq(residents.id, data.residentId), eq(residents.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!resident) throw new NotFoundError("That resident no longer exists.");
  assertProperty(ctx, resident.propertyId);

  const today = contextToday(ctx);

  return withTransaction(ctx, async (tx) => {
    const invoice = await insertInvoice(tx, {
      residentId: resident.id,
      propertyId: resident.propertyId,
      cycleKey: `adhoc:${today}:${Date.now().toString(36)}`,
      periodStart: null,
      periodEnd: null,
      issueDate: today,
      dueDate: data.dueDate,
      notes: data.notes || null,
      lines: data.lines.map((line) => ({
        kind: line.kind,
        description: line.description,
        unitPaise: line.amount,
      })),
    });

    await recordAudit(tx, {
      action: "invoice.created",
      entity: "invoice",
      entityId: invoice.id,
      propertyId: resident.propertyId,
      after: { number: invoice.number, totalPaise: invoice.totalPaise, lines: data.lines.length },
    });

    return invoice;
  });
}

/**
 * Voids an invoice that should not have been issued. Allowed only while no
 * payment has been applied — once money is attached the correction is an
 * adjustment on the ledger, not a disappearing invoice (FR-07).
 */
export async function voidInvoice(
  ctx: ServiceContext,
  invoiceId: string,
  reason: string,
): Promise<void> {
  requirePerm(ctx, "invoice:void");

  const [invoice] = await ctx.db
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!invoice) throw new NotFoundError("That invoice no longer exists.");
  assertProperty(ctx, invoice.propertyId);

  if (!reason.trim()) {
    throw new ValidationError("Give a reason for voiding this invoice.", {
      reason: "A reason is required.",
    });
  }
  if (invoice.status === "void") return;
  if (invoice.paidPaise > 0) {
    throw new ConflictError(
      "This invoice has payments against it. Reverse the payment first, or post an adjustment instead.",
    );
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(invoices)
      .set({ status: "void", voidedAt: ctx.now, voidReason: reason })
      .where(eq(invoices.id, invoiceId));

    await postLedgerEntry(tx, {
      residentId: invoice.residentId,
      propertyId: invoice.propertyId,
      type: "adjustment",
      description: `Invoice ${invoice.number} voided`,
      creditPaise: invoice.totalPaise,
      sourceTable: "invoices",
      sourceId: invoice.id,
      reason,
    });

    await recordAudit(tx, {
      action: "invoice.voided",
      entity: "invoice",
      entityId: invoiceId,
      propertyId: invoice.propertyId,
      reason,
      before: { status: invoice.status, totalPaise: invoice.totalPaise },
      after: { status: "void" },
    });
  });
}

export interface InvoiceListFilters {
  propertyIds?: string[];
  status?: InvoiceStatus | "overdue" | "all";
  residentId?: string;
  cycleKey?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface InvoiceListRow {
  id: string;
  number: string;
  residentId: string;
  residentName: string;
  residentCode: string;
  propertyId: string;
  propertyName: string;
  cycleKey: string;
  issueDate: string;
  dueDate: string;
  status: InvoiceStatus;
  totalPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  overdue: boolean;
}

export async function listInvoices(
  ctx: ServiceContext,
  filters: InvoiceListFilters = {},
): Promise<{ rows: InvoiceListRow[]; total: number; page: number; pageSize: number; sumOutstanding: number }> {
  const page = Math.max(filters.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 5), 100);
  const today = contextToday(ctx);

  // A resident reads their own invoices in the portal. They hold no property
  // scope and no finance permission, so the filter is forced to themselves
  // rather than trusted from the caller.
  const asResident = ctx.actor.residentId;
  const conditions = [eq(invoices.orgId, ctx.actor.orgId)];

  if (asResident) {
    conditions.push(eq(invoices.residentId, asResident));
  } else {
    requirePerm(ctx, "invoice:read");

    const scope = filters.propertyIds?.length
      ? filters.propertyIds.filter((id) => ctx.actor.propertyIds.includes(id))
      : ctx.actor.propertyIds;

    if (scope.length === 0) {
      return { rows: [], total: 0, page, pageSize, sumOutstanding: 0 };
    }

    conditions.push(inArray(invoices.propertyId, scope));
    if (filters.residentId) conditions.push(eq(invoices.residentId, filters.residentId));
  }
  if (filters.cycleKey) conditions.push(eq(invoices.cycleKey, filters.cycleKey));

  if (filters.status === "overdue") {
    conditions.push(inArray(invoices.status, ["issued", "part_paid"]));
    conditions.push(sql`${invoices.dueDate} < ${today}`);
  } else if (filters.status && filters.status !== "all") {
    conditions.push(eq(invoices.status, filters.status));
  }

  if (filters.search) {
    const term = `%${filters.search.toLowerCase()}%`;
    conditions.push(
      or(
        sql`lower(${invoices.number}) like ${term}`,
        sql`lower(${residents.name}) like ${term}`,
        sql`lower(${residents.code}) like ${term}`,
      )!,
    );
  }

  const [{ total }] = await ctx.db
    .select({ total: count() })
    .from(invoices)
    .innerJoin(residents, eq(residents.id, invoices.residentId))
    .where(and(...conditions));

  const [{ outstanding }] = await ctx.db
    .select({
      outstanding: sql<number>`coalesce(sum(${invoices.totalPaise} - ${invoices.paidPaise}), 0)::int`,
    })
    .from(invoices)
    .innerJoin(residents, eq(residents.id, invoices.residentId))
    .where(and(...conditions, ne(invoices.status, "void")));

  const rows = await ctx.db
    .select({
      id: invoices.id,
      number: invoices.number,
      residentId: invoices.residentId,
      residentName: residents.name,
      residentCode: residents.code,
      propertyId: invoices.propertyId,
      propertyName: properties.name,
      cycleKey: invoices.cycleKey,
      issueDate: invoices.issueDate,
      dueDate: invoices.dueDate,
      status: invoices.status,
      totalPaise: invoices.totalPaise,
      paidPaise: invoices.paidPaise,
    })
    .from(invoices)
    .innerJoin(residents, eq(residents.id, invoices.residentId))
    .innerJoin(properties, eq(properties.id, invoices.propertyId))
    .where(and(...conditions))
    .orderBy(desc(invoices.issueDate), desc(invoices.number))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    rows: rows.map((row) => ({
      ...row,
      outstandingPaise: row.totalPaise - row.paidPaise,
      overdue:
        (row.status === "issued" || row.status === "part_paid") &&
        row.dueDate < today &&
        row.totalPaise > row.paidPaise,
    })),
    total: Number(total),
    page,
    pageSize,
    sumOutstanding: Number(outstanding),
  };
}

export interface InvoiceDetail {
  invoice: Invoice;
  lines: InvoiceLine[];
  residentName: string;
  residentCode: string;
  residentPhone: string;
  residentEmail: string | null;
  propertyName: string;
  propertyCode: string;
  propertyAddress: string | null;
  propertyCity: string | null;
  propertyPincode: string | null;
  propertyPhone: string | null;
  roomCode: string | null;
  bedLabel: string | null;
  organisationName: string;
  receipts: {
    paymentId: string;
    amountPaise: number;
    receivedAt: Date;
    method: string;
    receiptNumber: string | null;
    status: string;
  }[];
}

export async function getInvoiceDetail(
  ctx: ServiceContext,
  invoiceId: string,
): Promise<InvoiceDetail> {
  const [row] = await ctx.db
    .select({
      invoice: invoices,
      residentName: residents.name,
      residentCode: residents.code,
      residentPhone: residents.phone,
      residentEmail: residents.email,
      residentId: residents.id,
      propertyName: properties.name,
      propertyCode: properties.code,
      propertyAddress: properties.addressLine,
      propertyCity: properties.city,
      propertyPincode: properties.pincode,
      propertyPhone: properties.contactPhone,
    })
    .from(invoices)
    .innerJoin(residents, eq(residents.id, invoices.residentId))
    .innerJoin(properties, eq(properties.id, invoices.propertyId))
    .where(and(eq(invoices.id, invoiceId), eq(invoices.orgId, ctx.actor.orgId)))
    .limit(1);

  if (!row) throw new NotFoundError("That invoice no longer exists.");

  // A resident may read their own invoice; anyone else needs the permission and
  // the property in scope.
  if (ctx.actor.residentId !== row.residentId) {
    requirePerm(ctx, "invoice:read");
    assertProperty(ctx, row.invoice.propertyId);
  }

  const lines = await ctx.db
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, invoiceId))
    .orderBy(asc(invoiceLines.kind), asc(invoiceLines.description));

  const [bedRow] = await ctx.db
    .select({ roomCode: rooms.code, bedLabel: beds.label })
    .from(allocations)
    .innerJoin(beds, eq(beds.id, allocations.bedId))
    .innerJoin(rooms, eq(rooms.id, beds.roomId))
    .where(eq(allocations.residentId, row.residentId))
    .orderBy(desc(allocations.startDate))
    .limit(1);

  const receipts = await ctx.db
    .select({
      paymentId: payments.id,
      amountPaise: paymentAllocations.amountPaise,
      receivedAt: payments.receivedAt,
      method: payments.method,
      receiptNumber: payments.receiptNumber,
      status: payments.status,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
    .where(eq(paymentAllocations.invoiceId, invoiceId))
    .orderBy(asc(payments.receivedAt));

  const [org] = await ctx.db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, ctx.actor.orgId))
    .limit(1);

  return {
    invoice: row.invoice,
    lines,
    residentName: row.residentName,
    residentCode: row.residentCode,
    residentPhone: row.residentPhone,
    residentEmail: row.residentEmail,
    propertyName: row.propertyName,
    propertyCode: row.propertyCode,
    propertyAddress: row.propertyAddress,
    propertyCity: row.propertyCity,
    propertyPincode: row.propertyPincode,
    propertyPhone: row.propertyPhone,
    roomCode: bedRow?.roomCode ?? null,
    bedLabel: bedRow?.bedLabel ?? null,
    organisationName: org?.name ?? "",
    receipts,
  };
}

/** Invoices with money still owed, oldest first — used to apply a receipt. */
export async function openInvoicesFor(db: DbHandle, residentId: string) {
  const rows = await db
    .select({
      id: invoices.id,
      number: invoices.number,
      dueDate: invoices.dueDate,
      totalPaise: invoices.totalPaise,
      paidPaise: invoices.paidPaise,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.residentId, residentId),
        inArray(invoices.status, ["issued", "part_paid"]),
        sql`${invoices.totalPaise} > ${invoices.paidPaise}`,
      ),
    )
    .orderBy(asc(invoices.dueDate), asc(invoices.number));

  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    dueDate: row.dueDate,
    outstandingPaise: row.totalPaise - row.paidPaise,
  }));
}

export async function listBillingRuns(ctx: ServiceContext, propertyId: string) {
  requirePerm(ctx, "invoice:read");
  assertProperty(ctx, propertyId);

  return ctx.db
    .select()
    .from(billingRuns)
    .where(eq(billingRuns.propertyId, propertyId))
    .orderBy(desc(billingRuns.createdAt))
    .limit(12);
}

/** Next cycle that has not been billed yet, for the default run date. */
export async function suggestedBillingReference(
  ctx: ServiceContext,
  propertyId: string,
): Promise<IsoDate> {
  const today = contextToday(ctx);
  const [lastRun] = await ctx.db
    .select({ periodEnd: billingRuns.periodEnd })
    .from(billingRuns)
    .where(eq(billingRuns.propertyId, propertyId))
    .orderBy(desc(billingRuns.periodEnd))
    .limit(1);

  if (!lastRun) return today;
  const next = addDays(lastRun.periodEnd, 1);
  return next > today ? today : next;
}

/** Totals used by the invoice list header. */
export function summariseInvoices(rows: InvoiceListRow[]) {
  return {
    count: rows.length,
    billed: sumPaise(rows.map((row) => row.totalPaise)),
    collected: sumPaise(rows.map((row) => row.paidPaise)),
    outstanding: sumPaise(rows.map((row) => row.outstandingPaise)),
    overdue: sumPaise(rows.filter((row) => row.overdue).map((row) => row.outstandingPaise)),
  };
}

export async function invoiceCountsByStatus(ctx: ServiceContext, propertyIds: string[]) {
  if (propertyIds.length === 0) return { issued: 0, partPaid: 0, paid: 0, overdue: 0 };
  const today = contextToday(ctx);

  const rows = await ctx.db
    .select({ status: invoices.status, dueDate: invoices.dueDate, total: count() })
    .from(invoices)
    .where(and(inArray(invoices.propertyId, propertyIds), isNull(invoices.voidedAt)))
    .groupBy(invoices.status, invoices.dueDate);

  let issued = 0;
  let partPaid = 0;
  let paid = 0;
  let overdue = 0;

  for (const row of rows) {
    const value = Number(row.total);
    if (row.status === "issued") issued += value;
    if (row.status === "part_paid") partPaid += value;
    if (row.status === "paid") paid += value;
    if ((row.status === "issued" || row.status === "part_paid") && row.dueDate < today) {
      overdue += value;
    }
  }

  return { issued, partPaid, paid, overdue };
}
