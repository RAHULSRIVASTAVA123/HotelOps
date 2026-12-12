import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { DbHandle } from "@/lib/db/client";
import { beds, properties, residents, rooms, subscriptions } from "@/lib/db/schema";
import { BILLING_CYCLES } from "@/lib/domain/enums";
import { ConflictError, NotFoundError, QuotaError, ValidationError } from "@/lib/errors";
import { parseAmountToPaise } from "@/lib/domain/money";

import { recordAudit } from "./audit";
import { assertProperty, requirePerm, withTransaction, type ServiceContext } from "./context";
import { fieldErrorsFrom } from "./accounts";

export type Property = typeof properties.$inferSelect;

const amount = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === undefined || value === "" ? 0 : parseAmountToPaise(value)))
  .refine((value): value is number => value !== null && value >= 0, "Enter a valid amount");

export const propertySchema = z.object({
  name: z.string().trim().min(2, "Enter a property name").max(120),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,12}$/, "Use 2–12 letters, digits or hyphens"),
  addressLine: z.string().trim().max(240).optional().or(z.literal("")),
  city: z.string().trim().max(80).optional().or(z.literal("")),
  state: z.string().trim().max(80).optional().or(z.literal("")),
  pincode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter a 6-digit PIN code")
    .optional()
    .or(z.literal("")),
  contactPhone: z.string().trim().max(20).optional().or(z.literal("")),
  contactEmail: z.string().trim().toLowerCase().email("Enter a valid email").optional().or(z.literal("")),
  billingCycle: z.enum(BILLING_CYCLES),
  billingAnchorDay: z.coerce.number().int().min(1, "Day must be 1–28").max(28, "Day must be 1–28"),
  noticePeriodDays: z.coerce.number().int().min(0).max(180),
  graceDays: z.coerce.number().int().min(0).max(60),
  lateFeePaise: amount,
  lateFeePercentBps: z.coerce.number().int().min(0).max(2000),
  securityDepositPaise: amount,
  amenities: z.array(z.string().trim().max(40)).max(30).default([]),
});

export type PropertyInput = z.input<typeof propertySchema>;

export async function listProperties(ctx: ServiceContext): Promise<Property[]> {
  requirePerm(ctx, "property:read");
  if (ctx.actor.propertyIds.length === 0) return [];

  return ctx.db
    .select()
    .from(properties)
    .where(
      and(eq(properties.orgId, ctx.actor.orgId), inArray(properties.id, ctx.actor.propertyIds)),
    )
    .orderBy(asc(properties.archivedAt), asc(properties.name));
}

export async function getProperty(ctx: ServiceContext, propertyId: string): Promise<Property> {
  requirePerm(ctx, "property:read");
  assertProperty(ctx, propertyId);

  const [property] = await ctx.db
    .select()
    .from(properties)
    .where(and(eq(properties.id, propertyId), eq(properties.orgId, ctx.actor.orgId)))
    .limit(1);

  if (!property) throw new NotFoundError("That property no longer exists.");
  return property;
}

/**
 * Creates a property, enforcing the plan's property allowance (FR-17). The
 * check counts live properties only, so archiving one frees the slot.
 */
export async function createProperty(
  ctx: ServiceContext,
  input: PropertyInput,
): Promise<Property> {
  requirePerm(ctx, "property:create");

  const parsed = propertySchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const [quota] = await ctx.db
    .select({ propertyQuota: subscriptions.propertyQuota, status: subscriptions.status })
    .from(subscriptions)
    .where(eq(subscriptions.orgId, ctx.actor.orgId))
    .limit(1);

  const [{ live }] = await ctx.db
    .select({ live: count() })
    .from(properties)
    .where(and(eq(properties.orgId, ctx.actor.orgId), isNull(properties.archivedAt)));

  if (quota && Number(live) >= quota.propertyQuota) {
    throw new QuotaError(
      `Your plan covers ${quota.propertyQuota} ${quota.propertyQuota === 1 ? "property" : "properties"}. Change the plan to add another.`,
      { propertyQuota: quota.propertyQuota, current: Number(live) },
    );
  }

  const [duplicate] = await ctx.db
    .select({ id: properties.id })
    .from(properties)
    .where(and(eq(properties.orgId, ctx.actor.orgId), eq(properties.code, data.code)))
    .limit(1);
  if (duplicate) {
    throw new ValidationError("That short code is already used in this organisation.", {
      code: "Already used — pick another code.",
    });
  }

  return withTransaction(ctx, async (tx) => {
    const [property] = await tx.db
      .insert(properties)
      .values({
        orgId: ctx.actor.orgId,
        name: data.name,
        code: data.code,
        addressLine: data.addressLine || null,
        city: data.city || null,
        state: data.state || null,
        pincode: data.pincode || null,
        contactPhone: data.contactPhone || null,
        contactEmail: data.contactEmail || null,
        billingCycle: data.billingCycle,
        billingAnchorDay: data.billingAnchorDay,
        noticePeriodDays: data.noticePeriodDays,
        graceDays: data.graceDays,
        lateFeePaise: data.lateFeePaise,
        lateFeePercentBps: data.lateFeePercentBps,
        securityDepositPaise: data.securityDepositPaise,
        amenities: data.amenities,
      })
      .returning();

    await recordAudit(tx, {
      action: "property.created",
      entity: "property",
      entityId: property.id,
      propertyId: property.id,
      after: { name: property.name, code: property.code },
    });

    return property;
  });
}

export async function updateProperty(
  ctx: ServiceContext,
  propertyId: string,
  input: PropertyInput,
): Promise<Property> {
  requirePerm(ctx, "property:manage");
  const before = await getProperty(ctx, propertyId);

  const parsed = propertySchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const [duplicate] = await ctx.db
    .select({ id: properties.id })
    .from(properties)
    .where(and(eq(properties.orgId, ctx.actor.orgId), eq(properties.code, data.code)))
    .limit(1);
  if (duplicate && duplicate.id !== propertyId) {
    throw new ValidationError("That short code is already used in this organisation.", {
      code: "Already used — pick another code.",
    });
  }

  return withTransaction(ctx, async (tx) => {
    const [property] = await tx.db
      .update(properties)
      .set({
        name: data.name,
        code: data.code,
        addressLine: data.addressLine || null,
        city: data.city || null,
        state: data.state || null,
        pincode: data.pincode || null,
        contactPhone: data.contactPhone || null,
        contactEmail: data.contactEmail || null,
        billingCycle: data.billingCycle,
        billingAnchorDay: data.billingAnchorDay,
        noticePeriodDays: data.noticePeriodDays,
        graceDays: data.graceDays,
        lateFeePaise: data.lateFeePaise,
        lateFeePercentBps: data.lateFeePercentBps,
        securityDepositPaise: data.securityDepositPaise,
        amenities: data.amenities,
      })
      .where(eq(properties.id, propertyId))
      .returning();

    await recordAudit(tx, {
      action: "property.updated",
      entity: "property",
      entityId: propertyId,
      propertyId,
      before: {
        name: before.name,
        code: before.code,
        billingCycle: before.billingCycle,
        noticePeriodDays: before.noticePeriodDays,
        securityDepositPaise: before.securityDepositPaise,
      },
      after: {
        name: property.name,
        code: property.code,
        billingCycle: property.billingCycle,
        noticePeriodDays: property.noticePeriodDays,
        securityDepositPaise: property.securityDepositPaise,
      },
    });

    return property;
  });
}

/**
 * Archives a property instead of deleting it, so its billing and stay history
 * survives (FR-01). A property with residents still in residence cannot be
 * archived — they have to be checked out or transferred first.
 */
export async function archiveProperty(
  ctx: ServiceContext,
  propertyId: string,
  reason?: string,
): Promise<void> {
  requirePerm(ctx, "property:manage");
  const property = await getProperty(ctx, propertyId);
  if (property.archivedAt) return;

  const [{ active }] = await ctx.db
    .select({ active: count() })
    .from(residents)
    .where(
      and(
        eq(residents.propertyId, propertyId),
        inArray(residents.status, ["active", "reserved", "notice"]),
      ),
    );

  if (Number(active) > 0) {
    throw new ConflictError(
      `${active} resident${Number(active) === 1 ? " is" : "s are"} still allocated here. Check them out or transfer them before archiving.`,
    );
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(properties)
      .set({ archivedAt: tx.now })
      .where(eq(properties.id, propertyId));
    await recordAudit(tx, {
      action: "property.archived",
      entity: "property",
      entityId: propertyId,
      propertyId,
      reason: reason ?? null,
      before: { archivedAt: null },
      after: { archivedAt: tx.now },
    });
  });
}

export async function restoreProperty(ctx: ServiceContext, propertyId: string): Promise<void> {
  requirePerm(ctx, "property:manage");
  await getProperty(ctx, propertyId);

  await withTransaction(ctx, async (tx) => {
    await tx.db.update(properties).set({ archivedAt: null }).where(eq(properties.id, propertyId));
    await recordAudit(tx, {
      action: "property.restored",
      entity: "property",
      entityId: propertyId,
      propertyId,
      after: { archivedAt: null },
    });
  });
}

export interface PropertyCapacity {
  propertyId: string;
  beds: number;
  rooms: number;
  occupied: number;
  reserved: number;
  vacant: number;
  unavailable: number;
}

/**
 * Bed counts per property.
 *
 * `vacant` is what can actually be sold today; beds under cleaning, repair or a
 * block are reported separately as `unavailable` and excluded from sellable
 * capacity, which is the definition used everywhere in the product (FR-16).
 */
export async function capacityByProperty(
  db: DbHandle,
  propertyIds: string[],
): Promise<Map<string, PropertyCapacity>> {
  const result = new Map<string, PropertyCapacity>();
  if (propertyIds.length === 0) return result;

  const bedRows = await db
    .select({
      propertyId: beds.propertyId,
      state: beds.state,
      total: count(),
    })
    .from(beds)
    .where(inArray(beds.propertyId, propertyIds))
    .groupBy(beds.propertyId, beds.state);

  const roomRows = await db
    .select({ propertyId: rooms.propertyId, total: count() })
    .from(rooms)
    .where(and(inArray(rooms.propertyId, propertyIds), sql`${rooms.status} <> 'archived'`))
    .groupBy(rooms.propertyId);

  for (const propertyId of propertyIds) {
    result.set(propertyId, {
      propertyId,
      beds: 0,
      rooms: 0,
      occupied: 0,
      reserved: 0,
      vacant: 0,
      unavailable: 0,
    });
  }

  for (const row of bedRows) {
    const entry = result.get(row.propertyId);
    if (!entry) continue;
    const total = Number(row.total);
    entry.beds += total;
    if (row.state === "occupied") entry.occupied += total;
    else if (row.state === "reserved") entry.reserved += total;
    else if (row.state === "vacant") entry.vacant += total;
    else entry.unavailable += total;
  }

  for (const row of roomRows) {
    const entry = result.get(row.propertyId);
    if (entry) entry.rooms = Number(row.total);
  }

  return result;
}

/**
 * Share of sellable capacity that is committed: occupied plus reserved beds
 * divided by (total beds − unavailable beds). Reserved beds are included
 * because they cannot be sold again; the UI labels the figure accordingly.
 */
export function occupancyRate(capacity: PropertyCapacity): number {
  const sellable = capacity.beds - capacity.unavailable;
  if (sellable <= 0) return 0;
  return Math.round(((capacity.occupied + capacity.reserved) / sellable) * 100);
}
