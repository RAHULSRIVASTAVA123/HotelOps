import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";

import type { DbHandle } from "@/lib/db/client";
import { allocations, beds, residents, rooms, stayEvents } from "@/lib/db/schema";
import { HOLDING_ALLOCATION_STATUSES } from "@/lib/domain/enums";
import { addDays, assertIsoDate, isAfter, isBefore, type IsoDate } from "@/lib/domain/dates";
import { parseAmountToPaise } from "@/lib/domain/money";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

import { fieldErrorsFrom } from "./accounts";
import { recordAudit } from "./audit";
import {
  assertProperty,
  contextToday,
  requirePerm,
  withTransaction,
  type ServiceContext,
} from "./context";
import { isUniqueViolation } from "./db-errors";

export type Allocation = typeof allocations.$inferSelect;

/** Default hold on a reservation before the bed is released again. */
export const DEFAULT_HOLD_HOURS = 48;

const rentField = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : parseAmountToPaise(value)))
  .refine((value): value is number | null => value === null || value >= 0, "Enter a valid rent");

export const reserveSchema = z.object({
  residentId: z.string().uuid(),
  bedId: z.string().uuid(),
  startDate: z.string().refine((value) => /^\d{4}-\d{2}-\d{2}$/.test(value), "Choose a start date"),
  rentPaise: rentField,
  holdHours: z.coerce.number().int().min(0).max(720).default(DEFAULT_HOLD_HOURS),
  reason: z.string().trim().max(200).optional().or(z.literal("")),
});

export type ReserveInput = z.input<typeof reserveSchema>;

export async function currentAllocation(
  db: DbHandle,
  residentId: string,
): Promise<Allocation | null> {
  const [allocation] = await db
    .select()
    .from(allocations)
    .where(
      and(
        eq(allocations.residentId, residentId),
        inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
      ),
    )
    .limit(1);
  return allocation ?? null;
}

/**
 * Reserves a bed for a resident (FR-03).
 *
 * Two staff members can press this at the same moment for the same bed: the
 * partial unique index on live allocations lets exactly one of them win, and
 * the other is told the bed has just gone. No table locks, no lost record.
 */
export async function reserveBed(ctx: ServiceContext, input: ReserveInput): Promise<Allocation> {
  requirePerm(ctx, "allocation:create");

  const parsed = reserveSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const [resident] = await ctx.db
    .select({
      id: residents.id,
      name: residents.name,
      propertyId: residents.propertyId,
      status: residents.status,
      rentPaise: residents.rentPaise,
      orgId: residents.orgId,
    })
    .from(residents)
    .where(and(eq(residents.id, data.residentId), eq(residents.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!resident) throw new NotFoundError("That resident no longer exists.");
  assertProperty(ctx, resident.propertyId);

  if (resident.status === "checked_out" || resident.status === "rejected") {
    throw new ConflictError(
      "This resident is not active. Re-onboard them before allocating a bed.",
    );
  }

  const [bed] = await ctx.db
    .select({
      id: beds.id,
      label: beds.label,
      state: beds.state,
      propertyId: beds.propertyId,
      rentPaise: beds.rentPaise,
      roomId: beds.roomId,
      roomCode: rooms.code,
      roomRentPaise: rooms.baseRentPaise,
      roomStatus: rooms.status,
    })
    .from(beds)
    .innerJoin(rooms, eq(rooms.id, beds.roomId))
    .where(and(eq(beds.id, data.bedId), eq(beds.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!bed) throw new NotFoundError("That bed no longer exists.");
  assertProperty(ctx, bed.propertyId);

  if (bed.propertyId !== resident.propertyId) {
    throw new ValidationError(
      "That bed is at a different property. Transfer the resident's property first.",
      { bedId: "Bed belongs to another property." },
    );
  }
  if (bed.roomStatus !== "active") {
    throw new ConflictError("That room is not in service, so its beds cannot be allocated.");
  }
  if (bed.state !== "vacant") {
    throw new ConflictError(
      `Bed ${bed.roomCode}-${bed.label} is marked ${bed.state} and cannot be allocated.`,
    );
  }

  const existing = await currentAllocation(ctx.db, data.residentId);
  if (existing) {
    throw new ConflictError(
      "This resident already holds a bed. Use transfer to move them instead.",
    );
  }

  const rentPaise = data.rentPaise ?? bed.rentPaise ?? bed.roomRentPaise ?? resident.rentPaise;
  const holdExpiresAt =
    data.holdHours > 0 ? new Date(ctx.now.getTime() + data.holdHours * 3_600_000) : null;

  try {
    return await withTransaction(ctx, async (tx) => {
      const [allocation] = await tx.db
        .insert(allocations)
        .values({
          orgId: ctx.actor.orgId,
          propertyId: bed.propertyId,
          bedId: bed.id,
          residentId: resident.id,
          status: "reserved",
          rentPaise,
          startDate: data.startDate,
          holdExpiresAt,
          reason: data.reason || null,
          createdBy: ctx.actor.userId,
        })
        .returning();

      await tx.db
        .update(beds)
        .set({ state: "reserved", stateNote: `Held for ${resident.name}` })
        .where(eq(beds.id, bed.id));

      await tx.db
        .update(residents)
        .set({
          status: resident.status === "active" ? "active" : "reserved",
          rentPaise,
          onboardingStep: "allocation",
        })
        .where(eq(residents.id, resident.id));

      await tx.db.insert(stayEvents).values({
        orgId: ctx.actor.orgId,
        residentId: resident.id,
        allocationId: allocation.id,
        type: "bed_reserved",
        note: `Bed ${bed.roomCode}-${bed.label} held from ${data.startDate}`,
        meta: { bedId: bed.id, rentPaise, holdExpiresAt: holdExpiresAt?.toISOString() ?? null },
        actorUserId: ctx.actor.userId,
      });

      await recordAudit(tx, {
        action: "allocation.reserved",
        entity: "allocation",
        entityId: allocation.id,
        propertyId: bed.propertyId,
        after: {
          residentId: resident.id,
          bedId: bed.id,
          bed: `${bed.roomCode}-${bed.label}`,
          startDate: data.startDate,
          rentPaise,
        },
      });

      return allocation;
    });
  } catch (error) {
    if (isUniqueViolation(error, "allocations_one_live_per_bed")) {
      throw new ConflictError(
        "Someone else allocated that bed a moment ago. Pick another bed and try again.",
      );
    }
    if (isUniqueViolation(error, "allocations_one_live_per_resident")) {
      throw new ConflictError("This resident already holds a bed. Use transfer instead.");
    }
    throw error;
  }
}

export const checkInSchema = z.object({
  residentId: z.string().uuid(),
  effectiveDate: z.string().refine((value) => /^\d{4}-\d{2}-\d{2}$/.test(value), "Choose a date"),
  keysIssued: z.boolean().default(false),
  rulesAcknowledged: z.boolean().default(false),
  note: z.string().trim().max(240).optional().or(z.literal("")),
});

export type CheckInInput = z.input<typeof checkInSchema>;

/**
 * Confirms arrival (FR-06). A reservation is not occupancy: billing starts from
 * the effective date recorded here, and running this twice changes nothing the
 * second time.
 */
export async function checkInResident(
  ctx: ServiceContext,
  input: CheckInInput,
): Promise<{ allocation: Allocation; alreadyCheckedIn: boolean }> {
  requirePerm(ctx, "checkin:perform");

  const parsed = checkInSchema.safeParse(input);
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
  assertProperty(ctx, resident.propertyId);

  const allocation = await currentAllocation(ctx.db, resident.id);
  if (!allocation) {
    throw new ConflictError("Allocate a bed before checking this resident in.");
  }
  if (allocation.status === "active") {
    return { allocation, alreadyCheckedIn: true };
  }

  if (!data.rulesAcknowledged) {
    throw new ValidationError("Confirm that the house rules were acknowledged.", {
      rulesAcknowledged: "Required before check-in.",
    });
  }

  const today = contextToday(ctx);
  if (isBefore(data.effectiveDate, addDays(today, -31))) {
    throw new ValidationError("Backdating more than a month needs a ledger adjustment instead.", {
      effectiveDate: "Choose a date within the last month.",
    });
  }
  if (isAfter(data.effectiveDate, addDays(today, 31))) {
    throw new ValidationError("Check-in cannot be more than a month in the future.", {
      effectiveDate: "Choose a nearer date.",
    });
  }

  return withTransaction(ctx, async (tx) => {
    const [updated] = await tx.db
      .update(allocations)
      .set({
        status: "active",
        startDate: data.effectiveDate,
        holdExpiresAt: null,
      })
      .where(and(eq(allocations.id, allocation.id), eq(allocations.status, "reserved")))
      .returning();

    if (!updated) {
      throw new ConflictError("That reservation changed while you were working. Reload and retry.");
    }

    await tx.db
      .update(beds)
      .set({ state: "occupied", stateNote: null })
      .where(eq(beds.id, allocation.bedId));

    await tx.db
      .update(residents)
      .set({
        status: "active",
        joinedAt: resident.joinedAt ?? data.effectiveDate,
        checkedInAt: ctx.now,
        onboardingStep: "complete",
      })
      .where(eq(residents.id, resident.id));

    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId: resident.id,
      allocationId: allocation.id,
      type: "checked_in",
      note: data.note || `Checked in with effect from ${data.effectiveDate}`,
      meta: {
        keysIssued: data.keysIssued,
        rulesAcknowledged: data.rulesAcknowledged,
        effectiveDate: data.effectiveDate,
      },
      actorUserId: ctx.actor.userId,
    });

    await recordAudit(tx, {
      action: "resident.checked_in",
      entity: "allocation",
      entityId: allocation.id,
      propertyId: resident.propertyId,
      before: { status: "reserved" },
      after: { status: "active", effectiveDate: data.effectiveDate, keysIssued: data.keysIssued },
    });

    return { allocation: updated, alreadyCheckedIn: false };
  });
}

/** Releases a hold before check-in; the bed becomes sellable again. */
export async function cancelAllocation(
  ctx: ServiceContext,
  allocationId: string,
  reason: string,
): Promise<void> {
  requirePerm(ctx, "allocation:cancel");

  const [allocation] = await ctx.db
    .select()
    .from(allocations)
    .where(and(eq(allocations.id, allocationId), eq(allocations.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!allocation) throw new NotFoundError("That allocation no longer exists.");
  assertProperty(ctx, allocation.propertyId);

  if (allocation.status !== "reserved") {
    throw new ConflictError(
      "Only a held bed can be cancelled. Use checkout for a resident who has moved in.",
    );
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(allocations)
      .set({
        status: "cancelled",
        closedAt: ctx.now,
        closedBy: ctx.actor.userId,
        reason: reason || allocation.reason,
      })
      .where(eq(allocations.id, allocationId));

    await tx.db
      .update(beds)
      .set({ state: "vacant", stateNote: null })
      .where(eq(beds.id, allocation.bedId));

    await tx.db
      .update(residents)
      .set({ status: "onboarding", onboardingStep: "allocation" })
      .where(and(eq(residents.id, allocation.residentId), eq(residents.status, "reserved")));

    await tx.db.insert(stayEvents).values({
      orgId: ctx.actor.orgId,
      residentId: allocation.residentId,
      allocationId,
      type: "hold_released",
      note: reason,
      actorUserId: ctx.actor.userId,
    });

    await recordAudit(tx, {
      action: "allocation.cancelled",
      entity: "allocation",
      entityId: allocationId,
      propertyId: allocation.propertyId,
      reason,
      before: { status: allocation.status },
      after: { status: "cancelled" },
    });
  });
}

export const transferSchema = z.object({
  residentId: z.string().uuid(),
  toBedId: z.string().uuid(),
  effectiveDate: z.string().refine((value) => /^\d{4}-\d{2}-\d{2}$/.test(value), "Choose a date"),
  rentPaise: rentField,
  reason: z.string().trim().min(3, "Give a reason for the transfer").max(200),
});

export type TransferInput = z.input<typeof transferSchema>;

/**
 * Moves a resident to another bed (FR-03).
 *
 * The old allocation is closed and the new one opened in one transaction, so a
 * failure leaves the resident exactly where they were. Billing reads the date
 * ranges afterwards and prorates each side, which is why the old allocation
 * keeps its end date instead of being deleted.
 */
export async function transferResident(
  ctx: ServiceContext,
  input: TransferInput,
): Promise<Allocation> {
  requirePerm(ctx, "allocation:transfer");

  const parsed = transferSchema.safeParse(input);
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
  assertProperty(ctx, resident.propertyId);

  const existing = await currentAllocation(ctx.db, resident.id);
  if (!existing) throw new ConflictError("This resident does not hold a bed to transfer from.");
  if (existing.bedId === data.toBedId) {
    throw new ValidationError("That is the bed the resident already holds.", {
      toBedId: "Choose a different bed.",
    });
  }
  if (isBefore(data.effectiveDate, existing.startDate)) {
    throw new ValidationError("The transfer date cannot be before the current stay started.", {
      effectiveDate: `Choose ${existing.startDate} or later.`,
    });
  }

  const [target] = await ctx.db
    .select({
      id: beds.id,
      label: beds.label,
      state: beds.state,
      propertyId: beds.propertyId,
      rentPaise: beds.rentPaise,
      roomCode: rooms.code,
      roomRentPaise: rooms.baseRentPaise,
      roomStatus: rooms.status,
    })
    .from(beds)
    .innerJoin(rooms, eq(rooms.id, beds.roomId))
    .where(and(eq(beds.id, data.toBedId), eq(beds.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!target) throw new NotFoundError("That bed no longer exists.");
  assertProperty(ctx, target.propertyId);

  if (target.roomStatus !== "active") {
    throw new ConflictError("The destination room is not in service.");
  }
  if (target.state !== "vacant") {
    throw new ConflictError(
      `Bed ${target.roomCode}-${target.label} is marked ${target.state} and cannot take a transfer.`,
    );
  }

  const rentPaise = data.rentPaise ?? target.rentPaise ?? target.roomRentPaise ?? existing.rentPaise;

  try {
    return await withTransaction(ctx, async (tx) => {
      // Close the old allocation first; the unique index then allows the new
      // one. If the insert fails, the whole transfer rolls back.
      const [closed] = await tx.db
        .update(allocations)
        .set({
          status: "closed",
          endDate: addDays(data.effectiveDate, -1),
          closedAt: ctx.now,
          closedBy: ctx.actor.userId,
          reason: data.reason,
        })
        .where(
          and(
            eq(allocations.id, existing.id),
            inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
          ),
        )
        .returning();

      if (!closed) {
        throw new ConflictError("The current allocation changed while you were working. Reload and retry.");
      }

      const [created] = await tx.db
        .insert(allocations)
        .values({
          orgId: ctx.actor.orgId,
          propertyId: target.propertyId,
          bedId: target.id,
          residentId: resident.id,
          status: existing.status === "active" ? "active" : "reserved",
          rentPaise,
          startDate: data.effectiveDate,
          reason: data.reason,
          transferredFromId: existing.id,
          holdExpiresAt: existing.holdExpiresAt,
          createdBy: ctx.actor.userId,
        })
        .returning();

      await tx.db
        .update(beds)
        .set({
          // The vacated bed needs turning around before it is sellable again.
          state: existing.status === "active" ? "cleaning" : "vacant",
          stateNote: existing.status === "active" ? "Vacated on transfer" : null,
        })
        .where(eq(beds.id, existing.bedId));

      await tx.db
        .update(beds)
        .set({
          state: created.status === "active" ? "occupied" : "reserved",
          stateNote: created.status === "active" ? null : `Held for ${resident.name}`,
        })
        .where(eq(beds.id, target.id));

      await tx.db.update(residents).set({ rentPaise }).where(eq(residents.id, resident.id));

      await tx.db.insert(stayEvents).values({
        orgId: ctx.actor.orgId,
        residentId: resident.id,
        allocationId: created.id,
        type: "transferred",
        note: `Moved to ${target.roomCode}-${target.label} from ${data.effectiveDate}: ${data.reason}`,
        meta: {
          fromAllocationId: existing.id,
          fromBedId: existing.bedId,
          toBedId: target.id,
          rentPaise,
          previousRentPaise: existing.rentPaise,
        },
        actorUserId: ctx.actor.userId,
      });

      await recordAudit(tx, {
        action: "allocation.transferred",
        entity: "allocation",
        entityId: created.id,
        propertyId: target.propertyId,
        reason: data.reason,
        before: { bedId: existing.bedId, rentPaise: existing.rentPaise, endDate: closed.endDate },
        after: { bedId: target.id, rentPaise, startDate: data.effectiveDate },
      });

      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error, "allocations_one_live_per_bed")) {
      throw new ConflictError(
        "Someone else took that bed a moment ago. The resident has not been moved.",
      );
    }
    throw error;
  }
}

/**
 * Releases reservations whose hold has expired (FR-03). Run from the scheduled
 * job and also whenever the allocation screen is opened, so a stale hold never
 * blocks a sale for long.
 */
export async function expireHolds(ctx: ServiceContext): Promise<number> {
  const expired = await ctx.db
    .select({ id: allocations.id, bedId: allocations.bedId, residentId: allocations.residentId })
    .from(allocations)
    .where(
      and(
        eq(allocations.orgId, ctx.actor.orgId),
        eq(allocations.status, "reserved"),
        sql`${allocations.holdExpiresAt} is not null`,
        lt(allocations.holdExpiresAt, ctx.now),
      ),
    );

  if (expired.length === 0) return 0;

  await withTransaction(ctx, async (tx) => {
    for (const row of expired) {
      await tx.db
        .update(allocations)
        .set({ status: "cancelled", closedAt: ctx.now, reason: "Hold expired" })
        .where(eq(allocations.id, row.id));
      await tx.db
        .update(beds)
        .set({ state: "vacant", stateNote: null })
        .where(eq(beds.id, row.bedId));
      await tx.db
        .update(residents)
        .set({ status: "onboarding" })
        .where(and(eq(residents.id, row.residentId), eq(residents.status, "reserved")));
      await tx.db.insert(stayEvents).values({
        orgId: ctx.actor.orgId,
        residentId: row.residentId,
        allocationId: row.id,
        type: "hold_released",
        note: "Hold expired automatically",
      });
      await recordAudit(tx, {
        action: "allocation.hold_expired",
        entity: "allocation",
        entityId: row.id,
        after: { status: "cancelled" },
      });
    }
  });

  return expired.length;
}

export interface StayHistoryRow {
  allocation: Allocation;
  roomCode: string;
  bedLabel: string;
}

export async function stayHistory(db: DbHandle, residentId: string): Promise<StayHistoryRow[]> {
  const rows = await db
    .select({
      allocation: allocations,
      roomCode: rooms.code,
      bedLabel: beds.label,
    })
    .from(allocations)
    .innerJoin(beds, eq(beds.id, allocations.bedId))
    .innerJoin(rooms, eq(rooms.id, beds.roomId))
    .where(eq(allocations.residentId, residentId))
    .orderBy(desc(allocations.startDate), desc(allocations.createdAt));

  return rows;
}

/**
 * Allocation segments that overlap a billing period, used to prorate rent when
 * a resident moved in, transferred or left part way through (FR-07).
 */
export async function allocationSegments(
  db: DbHandle,
  residentId: string,
  periodStart: IsoDate,
  periodEnd: IsoDate,
): Promise<{ startDate: IsoDate; endDate: IsoDate | null; rentPaise: number; bedId: string }[]> {
  assertIsoDate(periodStart);
  assertIsoDate(periodEnd);

  const rows = await db
    .select({
      startDate: allocations.startDate,
      endDate: allocations.endDate,
      rentPaise: allocations.rentPaise,
      bedId: allocations.bedId,
      status: allocations.status,
    })
    .from(allocations)
    .where(
      and(
        eq(allocations.residentId, residentId),
        inArray(allocations.status, ["active", "closed"]),
        sql`${allocations.startDate} <= ${periodEnd}`,
        sql`(${allocations.endDate} is null or ${allocations.endDate} >= ${periodStart})`,
      ),
    )
    .orderBy(allocations.startDate);

  return rows.map((row) => ({
    startDate: row.startDate,
    endDate: row.endDate,
    rentPaise: row.rentPaise,
    bedId: row.bedId,
  }));
}

/** Beds that are free of a live allocation, including their room details. */
export async function countLiveAllocations(db: DbHandle, propertyId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(allocations)
    .where(
      and(
        eq(allocations.propertyId, propertyId),
        inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
        isNull(allocations.closedAt),
      ),
    );
  return Number(row?.total ?? 0);
}
