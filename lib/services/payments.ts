import { randomUUID } from "node:crypto";

import { and, asc, count, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import type { Database, DbHandle } from "@/lib/db/client";
import {
  invoiceLines,
  invoices,
  ledgerEntries,
  paymentAllocations,
  payments,
  properties,
  residents,
} from "@/lib/db/schema";
import { planPaymentAllocation } from "@/lib/domain/billing";
import { type IsoDate } from "@/lib/domain/dates";
import {
  OFFLINE_PAYMENT_METHODS,
  type PaymentMethod,
  type PaymentStatus,
} from "@/lib/domain/enums";
import { parseAmountToPaise } from "@/lib/domain/money";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { newProviderPaymentId, sandboxFeeFor, type ProviderCallback } from "@/lib/payments/gateway";

import { fieldErrorsFrom } from "./accounts";
import { recordAudit } from "./audit";
import {
  assertProperty,
  contextToday,
  requirePerm,
  systemActor,
  serviceContext,
  withTransaction,
  type ServiceContext,
} from "./context";
import { isUniqueViolation } from "./db-errors";
import { openInvoicesFor } from "./billing";
import { depositRecognisedForInvoice, postLedgerEntry, reverseLedgerEntry } from "./ledger";
import { financialYearFor, nextReceiptNumber } from "./numbering";

export type Payment = typeof payments.$inferSelect;

/**
 * Applies a successful payment to the resident's open invoices, oldest due date
 * first, and keeps the invoice, the ledger and the deposit balance in step.
 *
 * Called from the offline receipt form and from the provider callback, so both
 * routes produce identical records.
 */
async function applyPayment(
  ctx: ServiceContext,
  payment: Payment,
  options: { invoiceId?: string | null } = {},
): Promise<{ appliedPaise: number; advancePaise: number }> {
  if (payment.status !== "succeeded") return { appliedPaise: 0, advancePaise: 0 };

  // A deposit receipt is not an invoice payment: it increases the amount held
  // on the resident's behalf and nothing else.
  if (payment.isDeposit) {
    await postLedgerEntry(ctx, {
      residentId: payment.residentId,
      propertyId: payment.propertyId,
      type: "deposit_in",
      description: `Security deposit received${payment.receiptNumber ? ` (${payment.receiptNumber})` : ""}`,
      creditPaise: payment.amountPaise,
      isDeposit: true,
      sourceTable: "payments",
      sourceId: payment.id,
      occurredAt: payment.receivedAt,
    });
    return { appliedPaise: 0, advancePaise: 0 };
  }

  const open = await openInvoicesFor(ctx.db, payment.residentId);

  // When the payment was started from a specific invoice, that invoice is
  // settled first and the remainder flows to the others.
  const ordered = options.invoiceId
    ? [
        ...open.filter((invoice) => invoice.id === options.invoiceId),
        ...open.filter((invoice) => invoice.id !== options.invoiceId),
      ]
    : open;

  const plan = planPaymentAllocation(
    payment.amountPaise,
    ordered.map((invoice) => ({
      id: invoice.id,
      dueDate: invoice.dueDate as IsoDate,
      outstandingPaise: invoice.outstandingPaise,
    })),
  );

  for (const allocation of plan.allocations) {
    await ctx.db.insert(paymentAllocations).values({
      paymentId: payment.id,
      invoiceId: allocation.invoiceId,
      amountPaise: allocation.amountPaise,
    });

    const [invoice] = await ctx.db
      .select({
        id: invoices.id,
        totalPaise: invoices.totalPaise,
        paidPaise: invoices.paidPaise,
      })
      .from(invoices)
      .where(eq(invoices.id, allocation.invoiceId))
      .limit(1);

    const paid = invoice.paidPaise + allocation.amountPaise;
    await ctx.db
      .update(invoices)
      .set({
        paidPaise: paid,
        status: paid >= invoice.totalPaise ? "paid" : "part_paid",
      })
      .where(eq(invoices.id, allocation.invoiceId));

    await recogniseDepositPortion(ctx, allocation.invoiceId, payment);
  }

  // The payment itself is one credit on the operating ledger, whether or not it
  // happened to clear a whole invoice.
  await postLedgerEntry(ctx, {
    residentId: payment.residentId,
    propertyId: payment.propertyId,
    type: "payment",
    description: `Payment received${payment.receiptNumber ? ` (${payment.receiptNumber})` : ""}`,
    creditPaise: payment.amountPaise,
    sourceTable: "payments",
    sourceId: payment.id,
    occurredAt: payment.receivedAt,
  });

  return { appliedPaise: plan.appliedPaise, advancePaise: plan.unappliedPaise };
}

/**
 * Moves the paid part of a deposit line into the deposit sub-ledger, so the
 * deposit held is always what has actually been received — not what was
 * invoiced (FR-09, FR-10).
 */
async function recogniseDepositPortion(
  ctx: ServiceContext,
  invoiceId: string,
  payment: Payment,
): Promise<void> {
  const [depositLine] = await ctx.db
    .select({
      total: sql<number>`coalesce(sum(${invoiceLines.amountPaise}), 0)::int`,
    })
    .from(invoiceLines)
    .where(and(eq(invoiceLines.invoiceId, invoiceId), eq(invoiceLines.kind, "deposit")));

  const depositTotal = Number(depositLine?.total ?? 0);
  if (depositTotal <= 0) return;

  const [invoice] = await ctx.db
    .select({ paidPaise: invoices.paidPaise, number: invoices.number })
    .from(invoices)
    .where(eq(invoices.id, invoiceId))
    .limit(1);

  const recognised = await depositRecognisedForInvoice(ctx.db, invoiceId);
  const target = Math.min(invoice.paidPaise, depositTotal);
  const delta = target - recognised;
  if (delta <= 0) return;

  await postLedgerEntry(ctx, {
    residentId: payment.residentId,
    propertyId: payment.propertyId,
    type: "deposit_in",
    description: `Security deposit held (invoice ${invoice.number})`,
    creditPaise: delta,
    isDeposit: true,
    sourceTable: "invoices",
    sourceId: invoiceId,
    occurredAt: payment.receivedAt,
  });
}

export const offlinePaymentSchema = z.object({
  residentId: z.string().uuid(),
  amount: z
    .string()
    .trim()
    .transform((value) => parseAmountToPaise(value))
    .refine((value): value is number => value !== null && value > 0, "Enter the amount received"),
  method: z.enum(OFFLINE_PAYMENT_METHODS as [PaymentMethod, ...PaymentMethod[]]),
  receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date received"),
  reference: z.string().trim().max(80).optional().or(z.literal("")),
  notes: z.string().trim().max(240).optional().or(z.literal("")),
  isDeposit: z.boolean().default(false),
  invoiceId: z.string().uuid().optional().or(z.literal("")),
  /** Submitted by the form; a repeat submission resolves to the same payment. */
  idempotencyKey: z.string().trim().min(8).max(80),
});

export type OfflinePaymentInput = z.input<typeof offlinePaymentSchema>;

export interface RecordPaymentResult {
  payment: Payment;
  appliedPaise: number;
  advancePaise: number;
  duplicate: boolean;
}

/**
 * Records a payment taken at the desk (FR-08).
 *
 * The idempotency key comes from the form, so a double-click or a retried
 * request produces one receipt rather than two. Partial payments are expected
 * and leave the remaining dues visible.
 */
export async function recordOfflinePayment(
  ctx: ServiceContext,
  input: OfflinePaymentInput,
): Promise<RecordPaymentResult> {
  requirePerm(ctx, "payment:record");

  const parsed = offlinePaymentSchema.safeParse(input);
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
  if (data.receivedOn > today) {
    throw new ValidationError("A payment cannot be dated in the future.", {
      receivedOn: "Choose today or an earlier date.",
    });
  }

  const [existing] = await ctx.db
    .select()
    .from(payments)
    .where(
      and(eq(payments.orgId, ctx.actor.orgId), eq(payments.idempotencyKey, data.idempotencyKey)),
    )
    .limit(1);

  if (existing) {
    return { payment: existing, appliedPaise: 0, advancePaise: 0, duplicate: true };
  }

  try {
    return await withTransaction(ctx, async (tx) => {
      const receiptNumber = await nextReceiptNumber(
        tx.db,
        ctx.actor.orgId,
        financialYearFor(data.receivedOn),
      );

      const [payment] = await tx.db
        .insert(payments)
        .values({
          orgId: ctx.actor.orgId,
          propertyId: resident.propertyId,
          residentId: resident.id,
          receiptNumber,
          amountPaise: data.amount,
          method: data.method,
          status: "succeeded",
          reference: data.reference || null,
          notes: data.notes || null,
          isDeposit: data.isDeposit,
          idempotencyKey: data.idempotencyKey,
          receivedAt: new Date(`${data.receivedOn}T00:00:00.000Z`),
          settledAt: ctx.now,
          recordedBy: ctx.actor.userId,
        })
        .returning();

      const applied = await applyPayment(tx, payment, {
        invoiceId: data.invoiceId || null,
      });

      await recordAudit(tx, {
        action: "payment.recorded",
        entity: "payment",
        entityId: payment.id,
        propertyId: resident.propertyId,
        after: {
          receiptNumber,
          amountPaise: payment.amountPaise,
          method: payment.method,
          isDeposit: payment.isDeposit,
          appliedPaise: applied.appliedPaise,
          advancePaise: applied.advancePaise,
        },
      });

      return { payment, ...applied, duplicate: false };
    });
  } catch (error) {
    if (isUniqueViolation(error, "payments_idempotency_key")) {
      const [row] = await ctx.db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.orgId, ctx.actor.orgId),
            eq(payments.idempotencyKey, data.idempotencyKey),
          ),
        )
        .limit(1);
      if (row) return { payment: row, appliedPaise: 0, advancePaise: 0, duplicate: true };
    }
    throw error;
  }
}

export interface PaymentIntent {
  paymentId: string;
  providerPaymentId: string;
  amountPaise: number;
  residentId: string;
  invoiceId: string | null;
}

/**
 * Starts an online payment (FR-08). The row is created as pending: only the
 * provider's signed callback can mark it succeeded, never the browser.
 */
export async function createPaymentIntent(
  ctx: ServiceContext,
  input: { residentId: string; amountPaise: number; invoiceId?: string | null },
): Promise<PaymentIntent> {
  const [resident] = await ctx.db
    .select({ id: residents.id, propertyId: residents.propertyId })
    .from(residents)
    .where(and(eq(residents.id, input.residentId), eq(residents.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!resident) throw new NotFoundError("That resident no longer exists.");

  if (ctx.actor.residentId !== resident.id) {
    requirePerm(ctx, "payment:record");
    assertProperty(ctx, resident.propertyId);
  }

  if (input.amountPaise <= 0) {
    throw new ValidationError("Enter an amount to pay.", { amount: "Enter an amount." });
  }

  const providerPaymentId = newProviderPaymentId();

  const [payment] = await ctx.db
    .insert(payments)
    .values({
      orgId: ctx.actor.orgId,
      propertyId: resident.propertyId,
      residentId: resident.id,
      amountPaise: input.amountPaise,
      method: "online",
      status: "pending",
      providerPaymentId,
      idempotencyKey: `intent:${providerPaymentId}`,
      receivedAt: ctx.now,
      notes: input.invoiceId ? `Started for invoice ${input.invoiceId}` : null,
      recordedBy: ctx.actor.userId,
    })
    .returning();

  await recordAudit(ctx, {
    action: "payment.intent_created",
    entity: "payment",
    entityId: payment.id,
    propertyId: resident.propertyId,
    after: { providerPaymentId, amountPaise: input.amountPaise },
  });

  return {
    paymentId: payment.id,
    providerPaymentId,
    amountPaise: input.amountPaise,
    residentId: resident.id,
    invoiceId: input.invoiceId ?? null,
  };
}

export interface CallbackResult {
  status: "applied" | "duplicate" | "failed_recorded" | "reversed" | "unknown_payment";
  paymentId?: string;
}

/**
 * Handles the provider callback.
 *
 * Runs without a signed-in user, so it builds its own system context. Replays
 * are expected: the first callback for a payment decides the outcome and later
 * ones are acknowledged without changing anything (FR-08).
 */
export async function handleProviderCallback(
  db: Database,
  callback: ProviderCallback,
): Promise<CallbackResult> {
  const [payment] = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.providerPaymentId, callback.providerPaymentId),
        eq(payments.orgId, callback.orgId),
      ),
    )
    .limit(1);

  if (!payment) return { status: "unknown_payment" };

  const ctx = serviceContext(
    db,
    systemActor(callback.orgId, [payment.propertyId]),
    callback.occurredAt ? new Date(callback.occurredAt) : new Date(),
  );
  ctx.actor.label = "Payment provider";

  if (payment.status !== "pending") {
    // Already settled by an earlier callback.
    return { status: "duplicate", paymentId: payment.id };
  }

  if (callback.outcome === "failed") {
    await withTransaction(ctx, async (tx) => {
      await tx.db
        .update(payments)
        .set({ status: "failed", failureReason: callback.failureReason ?? "Declined by provider" })
        .where(eq(payments.id, payment.id));
      await recordAudit(tx, {
        action: "payment.failed",
        entity: "payment",
        entityId: payment.id,
        propertyId: payment.propertyId,
        after: { reason: callback.failureReason ?? "Declined by provider" },
      });
    });
    return { status: "failed_recorded", paymentId: payment.id };
  }

  if (callback.outcome === "reversed") {
    await withTransaction(ctx, async (tx) => {
      await tx.db
        .update(payments)
        .set({ status: "reversed", failureReason: callback.failureReason ?? "Reversed by provider" })
        .where(eq(payments.id, payment.id));
      await recordAudit(tx, {
        action: "payment.reversed",
        entity: "payment",
        entityId: payment.id,
        propertyId: payment.propertyId,
        after: { reason: callback.failureReason ?? "Reversed by provider" },
      });
    });
    return { status: "reversed", paymentId: payment.id };
  }

  const invoiceId = extractInvoiceId(payment.notes) ?? callback.invoiceId ?? null;

  await withTransaction(ctx, async (tx) => {
    const receiptNumber = await nextReceiptNumber(
      tx.db,
      callback.orgId,
      financialYearFor(ctx.now.toISOString().slice(0, 10)),
    );

    const [updated] = await tx.db
      .update(payments)
      .set({
        status: "succeeded",
        receiptNumber,
        providerFeePaise: callback.feePaise ?? sandboxFeeFor(payment.amountPaise),
        settledAt: ctx.now,
        receivedAt: ctx.now,
        idempotencyKey: `provider:${callback.providerPaymentId}`,
      })
      .where(and(eq(payments.id, payment.id), eq(payments.status, "pending")))
      .returning();

    if (!updated) return;

    await applyPayment(tx, updated, { invoiceId });

    await recordAudit(tx, {
      action: "payment.succeeded",
      entity: "payment",
      entityId: updated.id,
      propertyId: updated.propertyId,
      after: {
        providerPaymentId: callback.providerPaymentId,
        amountPaise: updated.amountPaise,
        feePaise: updated.providerFeePaise,
        receiptNumber,
      },
    });
  });

  return { status: "applied", paymentId: payment.id };
}

function extractInvoiceId(notes: string | null): string | null {
  if (!notes) return null;
  const match = notes.match(/invoice ([0-9a-f-]{36})/i);
  return match ? match[1] : null;
}

/**
 * Reverses a payment that should not have been recorded (FR-09).
 *
 * The payment row stays, its allocations are undone, the invoices go back to
 * their earlier state and the ledger receives reversing entries. Nothing is
 * deleted, so the resident's statement shows what happened.
 */
export async function reversePayment(
  ctx: ServiceContext,
  paymentId: string,
  reason: string,
): Promise<void> {
  requirePerm(ctx, "payment:reverse");

  if (!reason.trim()) {
    throw new ValidationError("Give a reason for the reversal.", { reason: "A reason is required." });
  }

  const [payment] = await ctx.db
    .select()
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!payment) throw new NotFoundError("That payment no longer exists.");
  assertProperty(ctx, payment.propertyId);

  if (payment.status === "reversed") return;
  if (payment.status !== "succeeded") {
    throw new ConflictError("Only a successful payment can be reversed.");
  }

  await withTransaction(ctx, async (tx) => {
    const allocationRows = await tx.db
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.paymentId, paymentId));

    for (const allocation of allocationRows) {
      const [invoice] = await tx.db
        .select({
          id: invoices.id,
          paidPaise: invoices.paidPaise,
          totalPaise: invoices.totalPaise,
        })
        .from(invoices)
        .where(eq(invoices.id, allocation.invoiceId))
        .limit(1);

      const paid = Math.max(invoice.paidPaise - allocation.amountPaise, 0);
      await tx.db
        .update(invoices)
        .set({
          paidPaise: paid,
          status: paid === 0 ? "issued" : paid >= invoice.totalPaise ? "paid" : "part_paid",
        })
        .where(eq(invoices.id, allocation.invoiceId));
    }

    await tx.db.delete(paymentAllocations).where(eq(paymentAllocations.paymentId, paymentId));

    await tx.db
      .update(payments)
      .set({ status: "reversed", failureReason: reason })
      .where(eq(payments.id, paymentId));

    // Reverse every ledger entry this payment produced, including any deposit
    // that was recognised from it.
    const entries = await tx.db
      .select({ id: ledgerEntries.id })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.orgId, ctx.actor.orgId),
          eq(ledgerEntries.sourceTable, "payments"),
          eq(ledgerEntries.sourceId, paymentId),
          isNull(ledgerEntries.reversesEntryId),
        ),
      );

    for (const entry of entries) {
      await reverseLedgerEntry(tx, entry.id, reason);
    }

    await recordAudit(tx, {
      action: "payment.reversed",
      entity: "payment",
      entityId: paymentId,
      propertyId: payment.propertyId,
      reason,
      before: { status: payment.status, amountPaise: payment.amountPaise },
      after: { status: "reversed" },
    });
  });
}

export async function markPaymentReconciled(
  ctx: ServiceContext,
  paymentId: string,
  note?: string,
): Promise<void> {
  requirePerm(ctx, "payment:reconcile");

  const [payment] = await ctx.db
    .select()
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!payment) throw new NotFoundError("That payment no longer exists.");
  assertProperty(ctx, payment.propertyId);

  if (payment.status !== "succeeded") {
    throw new ConflictError("Only a successful payment can be marked reconciled.");
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(payments)
      .set({
        reconciledAt: ctx.now,
        reconciledBy: ctx.actor.userId,
        notes: note ? `${payment.notes ? `${payment.notes}\n` : ""}${note}` : payment.notes,
      })
      .where(eq(payments.id, paymentId));

    await recordAudit(tx, {
      action: "payment.reconciled",
      entity: "payment",
      entityId: paymentId,
      propertyId: payment.propertyId,
      reason: note ?? null,
      after: { reconciledAt: ctx.now },
    });
  });
}

export interface PaymentListFilters {
  propertyIds?: string[];
  status?: PaymentStatus | "all" | "unreconciled";
  method?: PaymentMethod;
  residentId?: string;
  from?: IsoDate;
  to?: IsoDate;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface PaymentListRow {
  id: string;
  receiptNumber: string | null;
  residentId: string;
  residentName: string;
  residentCode: string;
  propertyId: string;
  propertyName: string;
  amountPaise: number;
  providerFeePaise: number;
  method: PaymentMethod;
  status: PaymentStatus;
  reference: string | null;
  providerPaymentId: string | null;
  isDeposit: boolean;
  receivedAt: Date;
  reconciledAt: Date | null;
  allocatedPaise: number;
}

export async function listPayments(
  ctx: ServiceContext,
  filters: PaymentListFilters = {},
): Promise<{ rows: PaymentListRow[]; total: number; page: number; pageSize: number; sumReceived: number }> {
  requirePerm(ctx, "payment:read");

  const scope = filters.propertyIds?.length
    ? filters.propertyIds.filter((id) => ctx.actor.propertyIds.includes(id))
    : ctx.actor.propertyIds;

  const page = Math.max(filters.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 5), 100);

  if (scope.length === 0) return { rows: [], total: 0, page, pageSize, sumReceived: 0 };

  const conditions = [eq(payments.orgId, ctx.actor.orgId), inArray(payments.propertyId, scope)];

  if (filters.residentId) conditions.push(eq(payments.residentId, filters.residentId));
  if (filters.method) conditions.push(eq(payments.method, filters.method));
  if (filters.from) conditions.push(gte(payments.receivedAt, new Date(`${filters.from}T00:00:00Z`)));
  if (filters.to) conditions.push(lte(payments.receivedAt, new Date(`${filters.to}T23:59:59Z`)));

  if (filters.status === "unreconciled") {
    conditions.push(eq(payments.status, "succeeded"));
    conditions.push(isNull(payments.reconciledAt));
  } else if (filters.status && filters.status !== "all") {
    conditions.push(eq(payments.status, filters.status));
  }

  if (filters.search) {
    const term = `%${filters.search.toLowerCase()}%`;
    conditions.push(
      or(
        sql`lower(coalesce(${payments.receiptNumber}, '')) like ${term}`,
        sql`lower(coalesce(${payments.reference}, '')) like ${term}`,
        sql`lower(coalesce(${payments.providerPaymentId}, '')) like ${term}`,
        sql`lower(${residents.name}) like ${term}`,
        sql`lower(${residents.code}) like ${term}`,
      )!,
    );
  }

  const [{ total }] = await ctx.db
    .select({ total: count() })
    .from(payments)
    .innerJoin(residents, eq(residents.id, payments.residentId))
    .where(and(...conditions));

  const [{ received }] = await ctx.db
    .select({ received: sql<number>`coalesce(sum(${payments.amountPaise}), 0)::int` })
    .from(payments)
    .innerJoin(residents, eq(residents.id, payments.residentId))
    .where(and(...conditions, eq(payments.status, "succeeded")));

  const rows = await ctx.db
    .select({
      id: payments.id,
      receiptNumber: payments.receiptNumber,
      residentId: payments.residentId,
      residentName: residents.name,
      residentCode: residents.code,
      propertyId: payments.propertyId,
      propertyName: properties.name,
      amountPaise: payments.amountPaise,
      providerFeePaise: payments.providerFeePaise,
      method: payments.method,
      status: payments.status,
      reference: payments.reference,
      providerPaymentId: payments.providerPaymentId,
      isDeposit: payments.isDeposit,
      receivedAt: payments.receivedAt,
      reconciledAt: payments.reconciledAt,
      allocatedPaise: sql<number>`coalesce((
        select sum(pa.amount_paise) from payment_allocations pa where pa.payment_id = ${payments.id}
      ), 0)::int`,
    })
    .from(payments)
    .innerJoin(residents, eq(residents.id, payments.residentId))
    .innerJoin(properties, eq(properties.id, payments.propertyId))
    .where(and(...conditions))
    .orderBy(desc(payments.receivedAt), desc(payments.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    rows: rows.map((row) => ({ ...row, allocatedPaise: Number(row.allocatedPaise) })),
    total: Number(total),
    page,
    pageSize,
    sumReceived: Number(received),
  };
}

export interface ReconciliationBucket {
  label: string;
  description: string;
  rows: PaymentListRow[];
}

/**
 * The reconciliation view (FR-09): money that needs a human decision, grouped
 * by why. Nothing here is corrected automatically.
 */
export async function reconciliationBuckets(
  ctx: ServiceContext,
  propertyIds: string[],
): Promise<{ buckets: ReconciliationBucket[]; grossPaise: number; feePaise: number; netPaise: number }> {
  requirePerm(ctx, "payment:reconcile");

  const scope = propertyIds.filter((id) => ctx.actor.propertyIds.includes(id));
  if (scope.length === 0) {
    return { buckets: [], grossPaise: 0, feePaise: 0, netPaise: 0 };
  }

  const [pending, unreconciled, unapplied, failed] = await Promise.all([
    listPayments(ctx, { propertyIds: scope, status: "pending", pageSize: 50 }),
    listPayments(ctx, { propertyIds: scope, status: "unreconciled", pageSize: 50 }),
    listPayments(ctx, { propertyIds: scope, status: "succeeded", pageSize: 100 }),
    listPayments(ctx, { propertyIds: scope, status: "failed", pageSize: 25 }),
  ]);

  const advances = unapplied.rows.filter(
    (row) => !row.isDeposit && row.allocatedPaise < row.amountPaise,
  );

  const [totals] = await ctx.db
    .select({
      gross: sql<number>`coalesce(sum(${payments.amountPaise}), 0)::int`,
      fees: sql<number>`coalesce(sum(${payments.providerFeePaise}), 0)::int`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.orgId, ctx.actor.orgId),
        inArray(payments.propertyId, scope),
        eq(payments.status, "succeeded"),
        eq(payments.method, "online"),
      ),
    );

  const gross = Number(totals?.gross ?? 0);
  const fees = Number(totals?.fees ?? 0);

  return {
    buckets: [
      {
        label: "Awaiting provider confirmation",
        description:
          "Started online but not confirmed. These are not income yet and must not be treated as paid.",
        rows: pending.rows,
      },
      {
        label: "Money not fully applied",
        description:
          "Received, but part of it is sitting as an advance because there was no open invoice to settle.",
        rows: advances,
      },
      {
        label: "Not yet matched to a settlement",
        description: "Confirmed payments a person still needs to tick off against the bank statement.",
        rows: unreconciled.rows,
      },
      {
        label: "Failed attempts",
        description: "Kept for the record so a resident's failed attempt can be explained.",
        rows: failed.rows,
      },
    ],
    grossPaise: gross,
    feePaise: fees,
    netPaise: gross - fees,
  };
}

export async function getPaymentDetail(ctx: ServiceContext, paymentId: string) {
  const [row] = await ctx.db
    .select({
      payment: payments,
      residentName: residents.name,
      residentCode: residents.code,
      residentId: residents.id,
      propertyName: properties.name,
      propertyCode: properties.code,
      propertyCity: properties.city,
    })
    .from(payments)
    .innerJoin(residents, eq(residents.id, payments.residentId))
    .innerJoin(properties, eq(properties.id, payments.propertyId))
    .where(and(eq(payments.id, paymentId), eq(payments.orgId, ctx.actor.orgId)))
    .limit(1);

  if (!row) throw new NotFoundError("That payment no longer exists.");

  if (ctx.actor.residentId !== row.residentId) {
    requirePerm(ctx, "payment:read");
    assertProperty(ctx, row.payment.propertyId);
  }

  const allocationRows = await ctx.db
    .select({
      invoiceId: paymentAllocations.invoiceId,
      amountPaise: paymentAllocations.amountPaise,
      number: invoices.number,
      dueDate: invoices.dueDate,
    })
    .from(paymentAllocations)
    .innerJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
    .where(eq(paymentAllocations.paymentId, paymentId))
    .orderBy(asc(invoices.dueDate));

  return { ...row, allocations: allocationRows };
}

/** A fresh idempotency key for a receipt form. */
export function newIdempotencyKey(): string {
  return randomUUID();
}

export async function collectionsBetween(
  ctx: ServiceContext,
  propertyIds: string[],
  from: IsoDate,
  to: IsoDate,
) {
  if (propertyIds.length === 0) {
    return { receivedPaise: 0, depositPaise: 0, feePaise: 0, byMethod: [] as { method: PaymentMethod; totalPaise: number }[] };
  }

  const conditions = [
    eq(payments.orgId, ctx.actor.orgId),
    inArray(payments.propertyId, propertyIds),
    eq(payments.status, "succeeded"),
    gte(payments.receivedAt, new Date(`${from}T00:00:00Z`)),
    lte(payments.receivedAt, new Date(`${to}T23:59:59Z`)),
  ];

  const rows = await ctx.db
    .select({
      method: payments.method,
      isDeposit: payments.isDeposit,
      total: sql<number>`coalesce(sum(${payments.amountPaise}), 0)::int`,
      fees: sql<number>`coalesce(sum(${payments.providerFeePaise}), 0)::int`,
    })
    .from(payments)
    .where(and(...conditions))
    .groupBy(payments.method, payments.isDeposit);

  let received = 0;
  let deposit = 0;
  let fees = 0;
  const byMethod = new Map<PaymentMethod, number>();

  for (const row of rows) {
    const total = Number(row.total);
    received += total;
    fees += Number(row.fees);
    if (row.isDeposit) deposit += total;
    byMethod.set(row.method, (byMethod.get(row.method) ?? 0) + total);
  }

  return {
    receivedPaise: received,
    depositPaise: deposit,
    feePaise: fees,
    byMethod: [...byMethod.entries()].map(([method, totalPaise]) => ({ method, totalPaise })),
  };
}

/** Receipts for a resident, used by the portal and the statement. */
export async function listResidentPayments(db: DbHandle, residentId: string) {
  return db
    .select({
      id: payments.id,
      receiptNumber: payments.receiptNumber,
      amountPaise: payments.amountPaise,
      method: payments.method,
      status: payments.status,
      receivedAt: payments.receivedAt,
      isDeposit: payments.isDeposit,
      reference: payments.reference,
    })
    .from(payments)
    .where(and(eq(payments.residentId, residentId), ne(payments.status, "failed")))
    .orderBy(desc(payments.receivedAt));
}
