import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import {
  allocations,
  beds,
  checkoutDeductions,
  checkouts,
  ledgerEntries,
  properties,
  refunds,
  residents,
  rooms,
  stayEvents,
} from "@/lib/db/schema";
import { computeExitDate, computeSettlement } from "@/lib/domain/billing";
import { addDays, type IsoDate } from "@/lib/domain/dates";
import { OFFLINE_PAYMENT_METHODS, type CheckoutStatus, type PaymentMethod } from "@/lib/domain/enums";
import { parseAmountToPaise } from "@/lib/domain/money";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

import { fieldErrorsFrom } from "./accounts";
import { recordAudit } from "./audit";
import {
  assertProperty,
  contextToday,
  hasPerm,
  requirePerm,
  withTransaction,
  type ServiceContext,
} from "./context";
import { isUniqueViolation } from "./db-errors";
import { balanceFor, postLedgerEntry, reverseLedgerEntry } from "./ledger";

export type Checkout = typeof checkouts.$inferSelect;
export type CheckoutDeduction = typeof checkoutDeductions.$inferSelect;

export const noticeSchema = z.object({
  residentId: z.string().uuid(),
  requestedExitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the intended exit date"),
  reason: z.string().trim().max(300).optional().or(z.literal("")),
});

export type NoticeInput = z.input<typeof noticeSchema>;

/**
 * Records notice to vacate (FR-10).
 *
 * The date the resident asked for is kept as given, and the policy date is
 * computed alongside it; where the notice is short the later of the two becomes
 * the exit date, with the shortfall visible. Nothing about the original request
 * is overwritten.
 */
export async function giveNotice(ctx: ServiceContext, input: NoticeInput): Promise<Checkout> {
  requirePerm(ctx, "checkout:create");

  const parsed = noticeSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const [resident] = await ctx.db
    .select()
    .from(residents)
    .where(and(eq(residents.id, data.residentId), eq(residents.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!resident) throw new NotFoundError("That resident no longer exists.");

  const isSelf = ctx.actor.residentId === resident.id;
  if (!isSelf) assertProperty(ctx, resident.propertyId);

  if (resident.status === "checked_out") {
    throw new ConflictError("This resident has already checked out.");
  }
  if (resident.status !== "active" && resident.status !== "notice") {
    throw new ConflictError("Notice applies to a resident who has moved in.");
  }

  const [property] = await ctx.db
    .select({ noticePeriodDays: properties.noticePeriodDays })
    .from(properties)
    .where(eq(properties.id, resident.propertyId))
    .limit(1);

  const today = contextToday(ctx);
  const allocation = await ctx.db
    .select({ id: allocations.id })
    .from(allocations)
    .where(
      and(eq(allocations.residentId, resident.id), inArray(allocations.status, ["active", "reserved"])),
    )
    .limit(1);

  const { computedExitDate, policyExitDate, shortfallDays } = computeExitDate({
    noticeDate: today,
    requestedExitDate: data.requestedExitDate,
    noticePeriodDays: property?.noticePeriodDays ?? 30,
  });

  try {
    return await withTransaction(ctx, async (tx) => {
      const [checkout] = await tx.db
        .insert(checkouts)
        .values({
          orgId: ctx.actor.orgId,
          propertyId: resident.propertyId,
          residentId: resident.id,
          allocationId: allocation[0]?.id ?? null,
          status: "notice",
          noticeAt: ctx.now,
          noticeBy: ctx.actor.userId,
          noticeByLabel: isSelf ? `${resident.name} (resident)` : ctx.actor.label,
          requestedExitDate: data.requestedExitDate,
          computedExitDate,
          noticePeriodDays: property?.noticePeriodDays ?? 30,
          noticeReason: data.reason || null,
          depositPaise: 0,
        })
        .returning();

      await tx.db
        .update(residents)
        .set({ status: "notice" })
        .where(eq(residents.id, resident.id));

      await tx.db.insert(stayEvents).values({
        orgId: ctx.actor.orgId,
        residentId: resident.id,
        allocationId: allocation[0]?.id ?? null,
        type: "notice_given",
        note: `Notice for ${data.requestedExitDate}; exit date ${computedExitDate}`,
        meta: {
          requestedExitDate: data.requestedExitDate,
          policyExitDate,
          shortfallDays,
          reason: data.reason || null,
          givenBy: isSelf ? "resident" : "staff",
        },
        actorUserId: ctx.actor.userId,
      });

      await recordAudit(tx, {
        action: "checkout.notice_given",
        entity: "checkout",
        entityId: checkout.id,
        propertyId: resident.propertyId,
        reason: data.reason || null,
        after: {
          requestedExitDate: data.requestedExitDate,
          computedExitDate,
          shortfallDays,
        },
      });

      return checkout;
    });
  } catch (error) {
    if (isUniqueViolation(error, "checkouts_one_open_per_resident")) {
      throw new ConflictError("This resident already has a checkout in progress.");
    }
    throw error;
  }
}

export async function cancelNotice(
  ctx: ServiceContext,
  checkoutId: string,
  reason: string,
): Promise<void> {
  requirePerm(ctx, "checkout:create");
  const checkout = await loadCheckout(ctx, checkoutId);

  if (checkout.status === "completed") {
    throw new ConflictError("This checkout is already settled and cannot be cancelled.");
  }
  if (checkout.approvedAt) {
    throw new ConflictError("An approved settlement cannot be cancelled. Raise a dispute to reopen it.");
  }
  if (!reason.trim()) {
    throw new ValidationError("Give a reason for cancelling the notice.", {
      reason: "A reason is required.",
    });
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(checkouts)
      .set({ status: "cancelled", cancelledAt: ctx.now, disputeNote: null })
      .where(eq(checkouts.id, checkoutId));

    await tx.db
      .update(residents)
      .set({ status: "active" })
      .where(and(eq(residents.id, checkout.residentId), eq(residents.status, "notice")));

    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId: checkout.residentId,
      type: "notice_cancelled",
      note: reason,
      actorUserId: ctx.actor.userId,
    });

    await recordAudit(tx, {
      action: "checkout.notice_cancelled",
      entity: "checkout",
      entityId: checkoutId,
      propertyId: checkout.propertyId,
      reason,
      before: { status: checkout.status },
      after: { status: "cancelled" },
    });
  });
}

const deductionSchema = z.object({
  reason: z.string().trim().min(3, "Describe the deduction").max(160),
  amount: z
    .string()
    .trim()
    .transform((value) => parseAmountToPaise(value))
    .refine((value): value is number => value !== null && value > 0, "Enter an amount"),
});

export const inspectionSchema = z.object({
  note: z.string().trim().min(3, "Record what the inspection found").max(600),
  deductions: z.array(deductionSchema).max(20).default([]),
});

export type InspectionInput = z.input<typeof inspectionSchema>;

/**
 * Records the room inspection and the deductions claimed against the deposit.
 *
 * Deductions are itemised rather than entered as one lump, because an itemised
 * list is what a resident can actually question (FR-10).
 */
export async function recordInspection(
  ctx: ServiceContext,
  checkoutId: string,
  input: InspectionInput,
): Promise<Checkout> {
  requirePerm(ctx, "checkout:inspect");
  const checkout = await loadCheckout(ctx, checkoutId);

  if (checkout.status === "completed" || checkout.status === "cancelled") {
    throw new ConflictError("This checkout is closed.");
  }
  if (checkout.approvedAt) {
    throw new ConflictError(
      "The settlement has been approved. Reopen it as a dispute before changing deductions.",
    );
  }

  const parsed = inspectionSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const balance = await balanceFor(ctx.db, checkout.residentId);
  const deductionsTotal = data.deductions.reduce((total, row) => total + row.amount, 0);
  const settlement = computeSettlement({
    depositHeldPaise: balance.depositHeldPaise,
    outstandingDuesPaise: balance.duesPaise,
    deductionsPaise: deductionsTotal,
  });

  return withTransaction(ctx, async (tx) => {
    // Replacing the list while the settlement is still open is a correction of
    // the inspection, not of the ledger; nothing has been posted yet.
    await tx.db.delete(checkoutDeductions).where(eq(checkoutDeductions.checkoutId, checkoutId));

    if (data.deductions.length > 0) {
      await tx.db.insert(checkoutDeductions).values(
        data.deductions.map((row) => ({
          checkoutId,
          reason: row.reason,
          amountPaise: row.amount,
          createdBy: ctx.actor.userId,
        })),
      );
    }

    const [updated] = await tx.db
      .update(checkouts)
      .set({
        status: "inspected",
        inspectionNote: data.note,
        inspectedAt: ctx.now,
        inspectedBy: ctx.actor.userId,
        depositPaise: balance.depositHeldPaise,
        duesPaise: balance.duesPaise,
        deductionsPaise: deductionsTotal,
        refundablePaise: settlement.refundablePaise,
      })
      .where(eq(checkouts.id, checkoutId))
      .returning();

    await recordAudit(tx, {
      action: "checkout.inspected",
      entity: "checkout",
      entityId: checkoutId,
      propertyId: checkout.propertyId,
      before: { deductionsPaise: checkout.deductionsPaise },
      after: {
        deductionsPaise: deductionsTotal,
        depositPaise: balance.depositHeldPaise,
        duesPaise: balance.duesPaise,
        refundablePaise: settlement.refundablePaise,
        items: data.deductions.map((row) => ({ reason: row.reason, amountPaise: row.amount })),
      },
    });

    return updated;
  });
}

/** Marks the settlement as disputed so it cannot be quietly finalised. */
export async function raiseDispute(
  ctx: ServiceContext,
  checkoutId: string,
  note: string,
): Promise<void> {
  const checkout = await loadCheckout(ctx, checkoutId);
  const isSelf = ctx.actor.residentId === checkout.residentId;
  if (!isSelf) requirePerm(ctx, "checkout:inspect");

  if (!note.trim()) {
    throw new ValidationError("Describe what is disputed.", { note: "Please add a note." });
  }
  if (checkout.status === "completed") {
    throw new ConflictError("This settlement is already complete.");
  }

  await withTransaction(ctx, async (tx) => {
    const [disputed] = await tx.db
      .update(checkouts)
      .set({ status: "disputed", disputeNote: note, approvedAt: null, approvedBy: null })
      .where(
        and(
          eq(checkouts.id, checkoutId),
          eq(checkouts.status, checkout.status),
          checkout.approvedAt
            ? eq(checkouts.approvedAt, checkout.approvedAt)
            : isNull(checkouts.approvedAt),
        ),
      )
      .returning({ id: checkouts.id });
    if (!disputed) throw new ConflictError("This settlement changed. Refresh and try again.");

    if (checkout.approvedAt) {
      const reversedEntries = await tx.db
        .select({ entryId: ledgerEntries.reversesEntryId })
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.sourceTable, "checkouts"),
            eq(ledgerEntries.sourceId, checkoutId),
            eq(ledgerEntries.type, "reversal"),
            isNotNull(ledgerEntries.reversesEntryId),
          ),
        );
      const alreadyReversed = new Set(reversedEntries.map((entry) => entry.entryId));
      const approvalEntries = await tx.db
        .select({ id: ledgerEntries.id })
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.sourceTable, "checkouts"),
            eq(ledgerEntries.sourceId, checkoutId),
            inArray(ledgerEntries.type, ["adjustment", "deposit_out"]),
            isNull(ledgerEntries.reversesEntryId),
          ),
        );
      for (const entry of approvalEntries) {
        if (!alreadyReversed.has(entry.id)) {
          await reverseLedgerEntry(tx, entry.id, "Settlement reopened after a dispute");
        }
      }
    }

    await recordAudit(tx, {
      action: "checkout.disputed",
      entity: "checkout",
      entityId: checkoutId,
      propertyId: checkout.propertyId,
      reason: note,
      before: { status: checkout.status },
      after: { status: "disputed", raisedBy: isSelf ? "resident" : "staff" },
    });
  });
}

/**
 * Approves the settlement (FR-10).
 *
 * A disputed settlement cannot be approved until the dispute is resolved.
 */
export async function approveSettlement(
  ctx: ServiceContext,
  checkoutId: string,
  note?: string,
): Promise<Checkout> {
  requirePerm(ctx, "checkout:approve");
  const checkout = await loadCheckout(ctx, checkoutId);

  if (checkout.status === "completed") {
    throw new ConflictError("This settlement is already complete.");
  }
  if (checkout.status === "disputed") {
    throw new ConflictError(
      "Resolve the dispute first: record the inspection again with the agreed deductions.",
    );
  }
  if (checkout.status === "notice") {
    throw new ConflictError("Record the room inspection before approving a settlement.");
  }
  if (checkout.approvedAt) return checkout;

  return withTransaction(ctx, async (tx) => {
    const balance = await balanceFor(tx.db, checkout.residentId);
    const deductions = await tx.db
      .select()
      .from(checkoutDeductions)
      .where(eq(checkoutDeductions.checkoutId, checkoutId));
    const deductionsPaise = deductions.reduce((total, row) => total + row.amountPaise, 0);
    const settlement = computeSettlement({
      depositHeldPaise: balance.depositHeldPaise,
      outstandingDuesPaise: balance.duesPaise,
      deductionsPaise,
    });

    if (
      settlement.refundablePaise > 0 &&
      checkout.inspectedBy !== null &&
      checkout.inspectedBy === tx.actor.userId
    ) {
      throw new ConflictError("A different staff member must approve a refundable settlement.");
    }

    for (const deduction of deductions) {
      await postLedgerEntry(tx, {
        residentId: checkout.residentId,
        propertyId: checkout.propertyId,
        type: "adjustment",
        description: `Checkout deduction: ${deduction.reason}`,
        debitPaise: deduction.amountPaise,
        sourceTable: "checkouts",
        sourceId: checkoutId,
        reason: deduction.reason,
      });
    }

    if (settlement.depositAppliedPaise > 0) {
      await postLedgerEntry(tx, {
        residentId: checkout.residentId,
        propertyId: checkout.propertyId,
        type: "deposit_out",
        description: "Deposit applied to dues and checkout deductions",
        debitPaise: settlement.depositAppliedPaise,
        isDeposit: true,
        sourceTable: "checkouts",
        sourceId: checkoutId,
      });
      await postLedgerEntry(tx, {
        residentId: checkout.residentId,
        propertyId: checkout.propertyId,
        type: "deposit_out",
        description: "Deposit applied to outstanding balance",
        creditPaise: settlement.depositAppliedPaise,
        sourceTable: "checkouts",
        sourceId: checkoutId,
      });
    }

    const [updated] = await tx.db
      .update(checkouts)
      .set({
        status: "approved",
        approvedBy: ctx.actor.userId,
        approvedAt: ctx.now,
        depositPaise: balance.depositHeldPaise,
        duesPaise: balance.duesPaise,
        deductionsPaise,
        refundablePaise: settlement.refundablePaise,
        inspectionNote: note
          ? `${checkout.inspectionNote ?? ""}\nApproval note: ${note}`.trim()
          : checkout.inspectionNote,
      })
      .where(eq(checkouts.id, checkoutId))
      .returning();

    await recordAudit(tx, {
      action: "checkout.settlement_approved",
      entity: "checkout",
      entityId: checkoutId,
      propertyId: checkout.propertyId,
      reason: note ?? null,
      after: {
        depositPaise: balance.depositHeldPaise,
        duesPaise: balance.duesPaise,
        depositAppliedPaise: settlement.depositAppliedPaise,
        depositRefundPaise: settlement.depositRefundPaise,
        advanceCreditRefundPaise: settlement.advanceCreditPaise,
        refundablePaise: settlement.refundablePaise,
        payablePaise: settlement.payablePaise,
      },
    });

    return updated;
  });
}

export const completionSchema = z.object({
  method: z.enum(OFFLINE_PAYMENT_METHODS as [PaymentMethod, ...PaymentMethod[]]),
  reference: z.string().trim().max(80).optional().or(z.literal("")),
  exitConfirmed: z.boolean(),
  idempotencyKey: z.string().trim().min(8).max(80),
});

export type CompletionInput = z.input<typeof completionSchema>;

/**
 * Confirms the physical exit, pays the refund and releases the bed (FR-10).
 *
 * The refund is written once: a unique index on the checkout means a retried
 * submission cannot pay a resident twice. The bed goes to cleaning rather than
 * straight back on sale.
 */
export async function completeCheckout(
  ctx: ServiceContext,
  checkoutId: string,
  input: CompletionInput,
): Promise<{ checkout: Checkout; refundPaise: number; alreadyRefunded: boolean }> {
  requirePerm(ctx, "checkout:complete");
  const checkout = await loadCheckout(ctx, checkoutId);

  const parsed = completionSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  if (!data.exitConfirmed) {
    throw new ValidationError("Confirm that the resident has physically left.", {
      exitConfirmed: "Required before the bed is released.",
    });
  }
  if (checkout.status === "completed") {
    return { checkout, refundPaise: 0, alreadyRefunded: true };
  }
  if (checkout.status !== "approved") {
    throw new ConflictError("Approve the settlement before completing the checkout.");
  }

  const settlement = computeSettlement({
    depositHeldPaise: checkout.depositPaise,
    outstandingDuesPaise: checkout.duesPaise,
    deductionsPaise: checkout.deductionsPaise,
  });
  const refundPaise = checkout.refundablePaise;

  try {
    return await withTransaction(ctx, async (tx) => {
      const balance = await balanceFor(tx.db, checkout.residentId);
      if (
        balance.depositHeldPaise !== settlement.depositRefundPaise ||
        balance.duesPaise !== settlement.payablePaise - settlement.advanceCreditPaise
      ) {
        throw new ConflictError(
          "The resident balance changed after approval. Re-approve the settlement before paying.",
        );
      }

      if (refundPaise > 0) {
        await tx.db.insert(refunds).values({
          orgId: ctx.actor.orgId,
          checkoutId,
          residentId: checkout.residentId,
          amountPaise: refundPaise,
          method: data.method,
          reference: data.reference || null,
          idempotencyKey: data.idempotencyKey,
          processedBy: ctx.actor.userId,
          processedAt: ctx.now,
        });

        if (settlement.depositRefundPaise > 0) {
          await postLedgerEntry(tx, {
            residentId: checkout.residentId,
            propertyId: checkout.propertyId,
            type: "refund",
            description: `Deposit refunded by ${data.method}`,
            debitPaise: settlement.depositRefundPaise,
            isDeposit: true,
            sourceTable: "checkouts",
            sourceId: checkoutId,
            reason: data.reference || undefined,
          });
        }
        if (settlement.advanceCreditPaise > 0) {
          await postLedgerEntry(tx, {
            residentId: checkout.residentId,
            propertyId: checkout.propertyId,
            type: "refund",
            description: `Advance credit refunded by ${data.method}`,
            debitPaise: settlement.advanceCreditPaise,
            sourceTable: "checkouts",
            sourceId: checkoutId,
            reason: data.reference || undefined,
          });
        }
      }

      const [allocation] = await tx.db
        .select({ id: allocations.id, bedId: allocations.bedId })
        .from(allocations)
        .where(
          and(
            eq(allocations.residentId, checkout.residentId),
            inArray(allocations.status, ["active", "reserved"]),
          ),
        )
        .limit(1);

      if (allocation) {
        await tx.db
          .update(allocations)
          .set({
            status: "closed",
            endDate: checkout.computedExitDate,
            closedAt: ctx.now,
            closedBy: ctx.actor.userId,
            reason: "Checked out",
          })
          .where(eq(allocations.id, allocation.id));

        await tx.db
          .update(beds)
          .set({ state: "cleaning", stateNote: "Awaiting turnaround after checkout" })
          .where(eq(beds.id, allocation.bedId));
      }

      await tx.db
        .update(residents)
        .set({ status: "checked_out", checkedOutAt: ctx.now })
        .where(eq(residents.id, checkout.residentId));

      const [updated] = await tx.db
        .update(checkouts)
        .set({ status: "completed", exitConfirmedAt: ctx.now, refundablePaise: refundPaise })
        .where(eq(checkouts.id, checkoutId))
        .returning();

      await tx.db.insert(stayEvents).values({
        orgId: ctx.actor.orgId,
        residentId: checkout.residentId,
        allocationId: allocation?.id ?? null,
        type: "checked_out",
        note: `Exit confirmed; refund ${refundPaise} paise by ${data.method}`,
        meta: { refundPaise, method: data.method, reference: data.reference || null },
        actorUserId: ctx.actor.userId,
      });

      await recordAudit(tx, {
        action: "checkout.completed",
        entity: "checkout",
        entityId: checkoutId,
        propertyId: checkout.propertyId,
        after: { refundPaise, method: data.method, exitConfirmedAt: ctx.now },
      });

      return { checkout: updated, refundPaise, alreadyRefunded: false };
    });
  } catch (error) {
    if (
      isUniqueViolation(error, "refunds_one_per_checkout") ||
      isUniqueViolation(error, "refunds_idempotency_key")
    ) {
      throw new ConflictError("This settlement has already been refunded.");
    }
    throw error;
  }
}

export async function loadCheckout(ctx: ServiceContext, checkoutId: string): Promise<Checkout> {
  const [checkout] = await ctx.db
    .select()
    .from(checkouts)
    .where(and(eq(checkouts.id, checkoutId), eq(checkouts.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!checkout) throw new NotFoundError("That checkout no longer exists.");

  if (ctx.actor.residentId !== checkout.residentId) {
    assertProperty(ctx, checkout.propertyId);
  }
  return checkout;
}

export interface CheckoutRow {
  checkout: Checkout;
  residentName: string;
  residentCode: string;
  propertyName: string;
  roomCode: string | null;
  bedLabel: string | null;
  duesPaise: number;
  depositHeldPaise: number;
  refundPaise: number | null;
}

export async function listCheckouts(
  ctx: ServiceContext,
  filters: { propertyIds?: string[]; status?: CheckoutStatus | "open" | "all" } = {},
): Promise<CheckoutRow[]> {
  const conditions = [eq(checkouts.orgId, ctx.actor.orgId)];

  // A resident sees their own checkout in the portal and nobody else's.
  if (ctx.actor.residentId) {
    conditions.push(eq(checkouts.residentId, ctx.actor.residentId));
  } else {
    const scope = (filters.propertyIds?.length ? filters.propertyIds : ctx.actor.propertyIds).filter(
      (id) => ctx.actor.propertyIds.includes(id),
    );
    if (scope.length === 0) return [];
    if (
      !hasPerm(ctx, "checkout:create") &&
      !hasPerm(ctx, "checkout:inspect") &&
      !hasPerm(ctx, "checkout:complete")
    ) {
      requirePerm(ctx, "checkout:create");
    }
    conditions.push(inArray(checkouts.propertyId, scope));
  }
  if (filters.status === "open") {
    conditions.push(inArray(checkouts.status, ["notice", "inspected", "disputed", "approved"]));
  } else if (filters.status && filters.status !== "all") {
    conditions.push(eq(checkouts.status, filters.status));
  }

  const rows = await ctx.db
    .select({
      checkout: checkouts,
      residentName: residents.name,
      residentCode: residents.code,
      propertyName: properties.name,
      roomCode: rooms.code,
      bedLabel: beds.label,
      refundPaise: sql<number | null>`(select amount_paise from refunds where refunds.checkout_id = ${checkouts.id} limit 1)`,
    })
    .from(checkouts)
    .innerJoin(residents, eq(residents.id, checkouts.residentId))
    .innerJoin(properties, eq(properties.id, checkouts.propertyId))
    .leftJoin(allocations, eq(allocations.id, checkouts.allocationId))
    .leftJoin(beds, eq(beds.id, allocations.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(and(...conditions))
    .orderBy(asc(checkouts.computedExitDate), desc(checkouts.noticeAt))
    .limit(100);

  const balances = await Promise.all(
    rows.map((row) => balanceFor(ctx.db, row.checkout.residentId)),
  );

  return rows.map((row, index) => ({
    checkout: row.checkout,
    residentName: row.residentName,
    residentCode: row.residentCode,
    propertyName: row.propertyName,
    roomCode: row.roomCode,
    bedLabel: row.bedLabel,
    duesPaise: balances[index].duesPaise,
    depositHeldPaise: balances[index].depositHeldPaise,
    refundPaise: row.refundPaise === null ? null : Number(row.refundPaise),
  }));
}

export interface CheckoutDetail extends CheckoutRow {
  deductions: CheckoutDeduction[];
  refund: typeof refunds.$inferSelect | null;
  settlement: ReturnType<typeof computeSettlement>;
  noticePeriodMet: boolean;
}

export async function getCheckoutDetail(
  ctx: ServiceContext,
  checkoutId: string,
): Promise<CheckoutDetail> {
  const checkout = await loadCheckout(ctx, checkoutId);

  const [row] = await ctx.db
    .select({
      residentName: residents.name,
      residentCode: residents.code,
      propertyName: properties.name,
      roomCode: rooms.code,
      bedLabel: beds.label,
    })
    .from(checkouts)
    .innerJoin(residents, eq(residents.id, checkouts.residentId))
    .innerJoin(properties, eq(properties.id, checkouts.propertyId))
    .leftJoin(allocations, eq(allocations.id, checkouts.allocationId))
    .leftJoin(beds, eq(beds.id, allocations.bedId))
    .leftJoin(rooms, eq(rooms.id, beds.roomId))
    .where(eq(checkouts.id, checkoutId))
    .limit(1);

  const deductions = await ctx.db
    .select()
    .from(checkoutDeductions)
    .where(eq(checkoutDeductions.checkoutId, checkoutId))
    .orderBy(asc(checkoutDeductions.createdAt));

  const [refund] = await ctx.db
    .select()
    .from(refunds)
    .where(eq(refunds.checkoutId, checkoutId))
    .limit(1);

  const balance = await balanceFor(ctx.db, checkout.residentId);
  const deductionsTotal =
    checkout.status === "approved" || checkout.status === "completed"
      ? checkout.deductionsPaise
      : deductions.reduce((total, item) => total + item.amountPaise, 0);
  const settled = checkout.status === "approved" || checkout.status === "completed";
  const depositHeldPaise = settled ? checkout.depositPaise : balance.depositHeldPaise;
  const duesPaise = settled ? checkout.duesPaise : balance.duesPaise;
  const settlement = computeSettlement({
    depositHeldPaise,
    outstandingDuesPaise: duesPaise,
    deductionsPaise: deductionsTotal,
  });

  return {
    checkout,
    residentName: row?.residentName ?? "",
    residentCode: row?.residentCode ?? "",
    propertyName: row?.propertyName ?? "",
    roomCode: row?.roomCode ?? null,
    bedLabel: row?.bedLabel ?? null,
    duesPaise,
    depositHeldPaise,
    refundPaise: refund?.amountPaise ?? null,
    deductions,
    refund: refund ?? null,
    settlement:
      settled && checkout.refundablePaise !== settlement.refundablePaise
        ? { ...settlement, refundablePaise: checkout.refundablePaise }
        : settlement,
    noticePeriodMet:
      checkout.requestedExitDate >= addDays(checkout.noticeAt.toISOString().slice(0, 10), checkout.noticePeriodDays),
  };
}

/** Exits due in the next fortnight, for the command centre. */
export async function upcomingDepartures(
  ctx: ServiceContext,
  propertyIds: string[],
): Promise<CheckoutRow[]> {
  if (propertyIds.length === 0) return [];
  const today = contextToday(ctx);
  const horizon: IsoDate = addDays(today, 14);

  const rows = await listCheckouts(ctx, { propertyIds, status: "open" });
  return rows.filter((row) => row.checkout.computedExitDate <= horizon);
}
