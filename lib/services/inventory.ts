import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import {
  allocations,
  beds,
  buildings,
  residents,
  rooms,
  subscriptions,
} from "@/lib/db/schema";
import {
  BED_STATES,
  HOLDING_ALLOCATION_STATUSES,
  ROOM_STATUSES,
  type BedState,
  type RoomStatus,
} from "@/lib/domain/enums";
import { parseAmountToPaise } from "@/lib/domain/money";
import { ConflictError, NotFoundError, QuotaError, ValidationError } from "@/lib/errors";

import { fieldErrorsFrom } from "./accounts";
import { recordAudit } from "./audit";
import { assertProperty, requirePerm, withTransaction, type ServiceContext } from "./context";

export type Room = typeof rooms.$inferSelect;
export type Bed = typeof beds.$inferSelect;

const rentAmount = z
  .string()
  .trim()
  .transform((value) => (value === "" ? 0 : parseAmountToPaise(value)))
  .refine((value): value is number => value !== null && value >= 0, "Enter a valid amount");

export const roomSchema = z.object({
  propertyId: z.string().uuid(),
  buildingId: z.string().uuid().optional().or(z.literal("")),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9 \-/]{0,11}$/, "Use up to 12 letters, digits, spaces or hyphens"),
  floor: z.coerce.number().int().min(-2).max(60),
  roomType: z.string().trim().min(2).max(40).default("standard"),
  capacity: z.coerce.number().int().min(1, "At least one bed").max(20, "Up to 20 beds per room"),
  baseRentPaise: rentAmount,
  amenities: z.array(z.string().trim().max(40)).max(20).default([]),
  notes: z.string().trim().max(400).optional().or(z.literal("")),
});

export type RoomInput = z.input<typeof roomSchema>;

function bedLabel(index: number): string {
  // A, B, C … then A2, B2 for rooms with more than 26 beds.
  const letter = String.fromCharCode(65 + (index % 26));
  const cycle = Math.floor(index / 26);
  return cycle === 0 ? letter : `${letter}${cycle + 1}`;
}

async function assertBedQuota(ctx: ServiceContext, additional: number) {
  const [quota] = await ctx.db
    .select({ bedQuota: subscriptions.bedQuota })
    .from(subscriptions)
    .where(eq(subscriptions.orgId, ctx.actor.orgId))
    .limit(1);
  if (!quota) return;

  const [{ total }] = await ctx.db
    .select({ total: count() })
    .from(beds)
    .where(eq(beds.orgId, ctx.actor.orgId));

  if (Number(total) + additional > quota.bedQuota) {
    throw new QuotaError(
      `Your plan covers ${quota.bedQuota} beds and you are adding ${additional} to ${total}. Change the plan to add more.`,
      { bedQuota: quota.bedQuota, current: Number(total), additional },
    );
  }
}

/**
 * Creates a room with one bed per place. Bed identifiers are unique within the
 * room, and the room's capacity is what the beds add up to — the two cannot
 * drift apart (FR-02).
 */
export async function createRoom(ctx: ServiceContext, input: RoomInput): Promise<Room> {
  requirePerm(ctx, "room:manage");

  const parsed = roomSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;
  assertProperty(ctx, data.propertyId);
  await assertBedQuota(ctx, data.capacity);

  const [duplicate] = await ctx.db
    .select({ id: rooms.id })
    .from(rooms)
    .where(and(eq(rooms.propertyId, data.propertyId), eq(rooms.code, data.code)))
    .limit(1);
  if (duplicate) {
    throw new ValidationError("That room number already exists at this property.", {
      code: "Already used at this property.",
    });
  }

  return withTransaction(ctx, async (tx) => {
    const [room] = await tx.db
      .insert(rooms)
      .values({
        orgId: ctx.actor.orgId,
        propertyId: data.propertyId,
        buildingId: data.buildingId || null,
        code: data.code,
        floor: data.floor,
        roomType: data.roomType,
        capacity: data.capacity,
        baseRentPaise: data.baseRentPaise,
        amenities: data.amenities,
        notes: data.notes || null,
      })
      .returning();

    await tx.db.insert(beds).values(
      Array.from({ length: data.capacity }, (_, index) => ({
        orgId: ctx.actor.orgId,
        propertyId: data.propertyId,
        roomId: room.id,
        label: bedLabel(index),
        rentPaise: null,
        state: "vacant" as BedState,
      })),
    );

    await recordAudit(tx, {
      action: "room.created",
      entity: "room",
      entityId: room.id,
      propertyId: data.propertyId,
      after: { code: room.code, capacity: room.capacity, baseRentPaise: room.baseRentPaise },
    });

    return room;
  });
}

export const roomUpdateSchema = roomSchema
  .omit({ propertyId: true, capacity: true })
  .extend({ status: z.enum(ROOM_STATUSES) });

export type RoomUpdateInput = z.input<typeof roomUpdateSchema>;

/**
 * Updates room details. Capacity is changed by adding or removing beds, not by
 * editing a number, so the bed records stay authoritative.
 */
export async function updateRoom(
  ctx: ServiceContext,
  roomId: string,
  input: RoomUpdateInput,
): Promise<Room> {
  requirePerm(ctx, "room:manage");
  const existing = await getRoom(ctx, roomId);

  const parsed = roomUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const [duplicate] = await ctx.db
    .select({ id: rooms.id })
    .from(rooms)
    .where(and(eq(rooms.propertyId, existing.propertyId), eq(rooms.code, data.code)))
    .limit(1);
  if (duplicate && duplicate.id !== roomId) {
    throw new ValidationError("That room number already exists at this property.", {
      code: "Already used at this property.",
    });
  }

  if (data.status === "maintenance" || data.status === "archived") {
    const held = await ctx.db
      .select({ id: allocations.id })
      .from(allocations)
      .innerJoin(beds, eq(beds.id, allocations.bedId))
      .where(
        and(eq(beds.roomId, roomId), inArray(allocations.status, HOLDING_ALLOCATION_STATUSES)),
      )
      .limit(1);
    if (held.length > 0) {
      throw new ConflictError(
        "This room still has residents allocated to it. Transfer or check them out first.",
      );
    }
  }

  return withTransaction(ctx, async (tx) => {
    const [room] = await tx.db
      .update(rooms)
      .set({
        buildingId: data.buildingId || null,
        code: data.code,
        floor: data.floor,
        roomType: data.roomType,
        baseRentPaise: data.baseRentPaise,
        amenities: data.amenities,
        status: data.status,
        notes: data.notes || null,
      })
      .where(eq(rooms.id, roomId))
      .returning();

    // Putting a room under maintenance takes its free beds out of sellable
    // vacancy; restoring it returns them.
    if (data.status === "maintenance" && existing.status !== "maintenance") {
      await tx.db
        .update(beds)
        .set({ state: "maintenance", stateNote: "Room marked under maintenance" })
        .where(and(eq(beds.roomId, roomId), inArray(beds.state, ["vacant", "cleaning"])));
    }
    if (existing.status === "maintenance" && data.status === "active") {
      await tx.db
        .update(beds)
        .set({ state: "vacant", stateNote: null })
        .where(and(eq(beds.roomId, roomId), eq(beds.state, "maintenance")));
    }

    await recordAudit(tx, {
      action: "room.updated",
      entity: "room",
      entityId: roomId,
      propertyId: existing.propertyId,
      before: { code: existing.code, status: existing.status, baseRentPaise: existing.baseRentPaise },
      after: { code: room.code, status: room.status, baseRentPaise: room.baseRentPaise },
    });

    return room;
  });
}

export async function getRoom(ctx: ServiceContext, roomId: string): Promise<Room> {
  requirePerm(ctx, "property:read");
  const [room] = await ctx.db
    .select()
    .from(rooms)
    .where(and(eq(rooms.id, roomId), eq(rooms.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!room) throw new NotFoundError("That room no longer exists.");
  assertProperty(ctx, room.propertyId);
  return room;
}

export async function addBed(ctx: ServiceContext, roomId: string): Promise<Bed> {
  requirePerm(ctx, "bed:manage");
  const room = await getRoom(ctx, roomId);
  await assertBedQuota(ctx, 1);

  const existing = await ctx.db
    .select({ label: beds.label })
    .from(beds)
    .where(eq(beds.roomId, roomId));

  if (existing.length >= 20) {
    throw new ConflictError("A room can hold up to 20 beds.");
  }

  const used = new Set(existing.map((bed) => bed.label));
  let label = "";
  for (let index = 0; index < 40; index += 1) {
    const candidate = bedLabel(index);
    if (!used.has(candidate)) {
      label = candidate;
      break;
    }
  }

  return withTransaction(ctx, async (tx) => {
    const [bed] = await tx.db
      .insert(beds)
      .values({
        orgId: ctx.actor.orgId,
        propertyId: room.propertyId,
        roomId,
        label,
        state: "vacant",
      })
      .returning();

    await tx.db
      .update(rooms)
      .set({ capacity: existing.length + 1 })
      .where(eq(rooms.id, roomId));

    await recordAudit(tx, {
      action: "bed.added",
      entity: "bed",
      entityId: bed.id,
      propertyId: room.propertyId,
      after: { room: room.code, label },
    });

    return bed;
  });
}

export const bedStateSchema = z.object({
  state: z.enum(BED_STATES),
  note: z.string().trim().max(200).optional().or(z.literal("")),
});

/**
 * Changes a bed's state. An occupied or reserved bed cannot be moved by hand —
 * its state follows the allocation, so the board can never disagree with who is
 * actually living there.
 */
export async function setBedState(
  ctx: ServiceContext,
  bedId: string,
  input: z.input<typeof bedStateSchema>,
): Promise<Bed> {
  requirePerm(ctx, "bed:state");

  const parsed = bedStateSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Choose a valid bed state.", fieldErrorsFrom(parsed.error));
  }

  const [bed] = await ctx.db
    .select()
    .from(beds)
    .where(and(eq(beds.id, bedId), eq(beds.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!bed) throw new NotFoundError("That bed no longer exists.");
  assertProperty(ctx, bed.propertyId);

  if (bed.state === "occupied" || bed.state === "reserved") {
    throw new ConflictError(
      "This bed is held by an allocation. Transfer or check out the resident to free it.",
    );
  }
  if (parsed.data.state === "occupied" || parsed.data.state === "reserved") {
    throw new ValidationError("Allocate a resident to mark a bed occupied or reserved.", {
      state: "Use the allocation screen instead.",
    });
  }

  return withTransaction(ctx, async (tx) => {
    const [updated] = await tx.db
      .update(beds)
      .set({ state: parsed.data.state, stateNote: parsed.data.note || null })
      .where(eq(beds.id, bedId))
      .returning();

    await recordAudit(tx, {
      action: "bed.state_changed",
      entity: "bed",
      entityId: bedId,
      propertyId: bed.propertyId,
      reason: parsed.data.note || null,
      before: { state: bed.state },
      after: { state: updated.state },
    });

    return updated;
  });
}

/** Removes a bed that was never used. Anything with history is kept. */
export async function removeBed(ctx: ServiceContext, bedId: string): Promise<void> {
  requirePerm(ctx, "bed:manage");

  const [bed] = await ctx.db
    .select()
    .from(beds)
    .where(and(eq(beds.id, bedId), eq(beds.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!bed) throw new NotFoundError("That bed no longer exists.");
  assertProperty(ctx, bed.propertyId);

  const [history] = await ctx.db
    .select({ id: allocations.id })
    .from(allocations)
    .where(eq(allocations.bedId, bedId))
    .limit(1);

  if (history) {
    throw new ConflictError(
      "This bed has allocation history, so it cannot be deleted. Mark it blocked instead.",
    );
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db.delete(beds).where(eq(beds.id, bedId));
    const [{ total }] = await tx.db
      .select({ total: count() })
      .from(beds)
      .where(eq(beds.roomId, bed.roomId));
    await tx.db
      .update(rooms)
      .set({ capacity: Math.max(Number(total), 1) })
      .where(eq(rooms.id, bed.roomId));

    await recordAudit(tx, {
      action: "bed.removed",
      entity: "bed",
      entityId: bedId,
      propertyId: bed.propertyId,
      before: { label: bed.label, state: bed.state },
    });
  });
}

export interface BedWithOccupant {
  id: string;
  label: string;
  state: BedState;
  stateNote: string | null;
  rentPaise: number | null;
  residentId: string | null;
  residentName: string | null;
  residentCode: string | null;
  allocationId: string | null;
  allocationStatus: string | null;
  holdExpiresAt: Date | null;
  startDate: string | null;
}

export interface RoomWithBeds {
  room: Room;
  buildingName: string | null;
  beds: BedWithOccupant[];
}

/**
 * The occupancy board: rooms with their beds and current occupants, in one
 * query per table rather than one per room.
 */
export async function listRoomsWithBeds(
  ctx: ServiceContext,
  propertyId: string,
  filters: { state?: BedState; floor?: number; search?: string } = {},
): Promise<RoomWithBeds[]> {
  requirePerm(ctx, "property:read");
  assertProperty(ctx, propertyId);

  const roomRows = await ctx.db
    .select({
      room: rooms,
      buildingName: buildings.name,
    })
    .from(rooms)
    .leftJoin(buildings, eq(buildings.id, rooms.buildingId))
    .where(
      and(
        eq(rooms.propertyId, propertyId),
        sql`${rooms.status} <> 'archived'`,
        filters.floor === undefined ? undefined : eq(rooms.floor, filters.floor),
        filters.search
          ? sql`lower(${rooms.code}) like ${`%${filters.search.toLowerCase()}%`}`
          : undefined,
      ),
    )
    .orderBy(asc(rooms.floor), asc(rooms.code));

  if (roomRows.length === 0) return [];

  const bedRows = await ctx.db
    .select({
      id: beds.id,
      roomId: beds.roomId,
      label: beds.label,
      state: beds.state,
      stateNote: beds.stateNote,
      rentPaise: beds.rentPaise,
      allocationId: allocations.id,
      allocationStatus: allocations.status,
      holdExpiresAt: allocations.holdExpiresAt,
      startDate: allocations.startDate,
      residentId: residents.id,
      residentName: residents.name,
      residentCode: residents.code,
    })
    .from(beds)
    .leftJoin(
      allocations,
      and(
        eq(allocations.bedId, beds.id),
        inArray(allocations.status, HOLDING_ALLOCATION_STATUSES),
      ),
    )
    .leftJoin(residents, eq(residents.id, allocations.residentId))
    .where(
      and(
        inArray(
          beds.roomId,
          roomRows.map((row) => row.room.id),
        ),
        filters.state ? eq(beds.state, filters.state) : undefined,
      ),
    )
    .orderBy(asc(beds.label));

  return roomRows
    .map((row) => ({
      room: row.room,
      buildingName: row.buildingName,
      beds: bedRows
        .filter((bed) => bed.roomId === row.room.id)
        .map((bed) => ({
          id: bed.id,
          label: bed.label,
          state: bed.state,
          stateNote: bed.stateNote,
          rentPaise: bed.rentPaise,
          residentId: bed.residentId,
          residentName: bed.residentName,
          residentCode: bed.residentCode,
          allocationId: bed.allocationId,
          allocationStatus: bed.allocationStatus,
          holdExpiresAt: bed.holdExpiresAt,
          startDate: bed.startDate,
        })),
    }))
    .filter((row) => !filters.state || row.beds.length > 0);
}

/** Beds that can be allocated right now, for the allocation picker (FR-03). */
export async function listSellableBeds(ctx: ServiceContext, propertyId: string) {
  requirePerm(ctx, "property:read");
  assertProperty(ctx, propertyId);

  return ctx.db
    .select({
      bedId: beds.id,
      label: beds.label,
      bedRentPaise: beds.rentPaise,
      roomId: rooms.id,
      roomCode: rooms.code,
      floor: rooms.floor,
      roomType: rooms.roomType,
      capacity: rooms.capacity,
      baseRentPaise: rooms.baseRentPaise,
    })
    .from(beds)
    .innerJoin(rooms, eq(rooms.id, beds.roomId))
    .leftJoin(
      allocations,
      and(eq(allocations.bedId, beds.id), inArray(allocations.status, HOLDING_ALLOCATION_STATUSES)),
    )
    .where(
      and(
        eq(beds.propertyId, propertyId),
        eq(beds.state, "vacant"),
        eq(rooms.status, "active"),
        isNull(allocations.id),
      ),
    )
    .orderBy(asc(rooms.floor), asc(rooms.code), asc(beds.label));
}

export async function listFloors(ctx: ServiceContext, propertyId: string): Promise<number[]> {
  assertProperty(ctx, propertyId);
  const rows = await ctx.db
    .selectDistinct({ floor: rooms.floor })
    .from(rooms)
    .where(eq(rooms.propertyId, propertyId))
    .orderBy(asc(rooms.floor));
  return rows.map((row) => row.floor);
}

export const ROOM_TYPE_SUGGESTIONS = [
  "standard",
  "single",
  "double sharing",
  "triple sharing",
  "four sharing",
  "dormitory",
  "deluxe",
];

export function roomStatusLabel(status: RoomStatus): string {
  if (status === "active") return "In service";
  if (status === "maintenance") return "Under maintenance";
  return "Archived";
}
