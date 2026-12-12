import type { Actor } from "@/lib/auth/context";
import { permissionsForRole, type Permission } from "@/lib/auth/permissions";
import type { Database, DbHandle, Transaction } from "@/lib/db/client";
import type { RoleName } from "@/lib/domain/enums";
import { todayIn, type IsoDate } from "@/lib/domain/dates";
import { AuthorizationError } from "@/lib/errors";

/**
 * The slice of an actor that the service layer needs.
 *
 * Services never read cookies or call into Next.js: they receive this value.
 * That keeps the same code usable from a server action, a scheduled job and a
 * test, and it makes the permission checks easy to exercise directly.
 */
export interface ServiceActor {
  userId: string | null;
  label: string;
  role: RoleName;
  orgId: string;
  permissions: Set<Permission>;
  /** Properties this actor may touch; empty means none. */
  propertyIds: string[];
  residentId?: string | null;
  timezone: string;
}

export interface ServiceContext {
  db: DbHandle;
  actor: ServiceActor;
  now: Date;
}

export function serviceContext(
  db: DbHandle,
  actor: ServiceActor,
  now: Date = new Date(),
): ServiceContext {
  return { db, actor, now };
}

/** Builds the service actor for a signed-in person. */
export function actorFromSession(actor: Actor): ServiceActor {
  if (!actor.membership || !actor.org) {
    throw new AuthorizationError("This account is not linked to an organisation yet.");
  }
  return {
    userId: actor.user.id,
    label: actor.user.name,
    role: actor.membership.role,
    orgId: actor.org.id,
    permissions: actor.permissions,
    propertyIds: actor.properties.map((property) => property.id),
    residentId: actor.resident?.id ?? null,
    timezone: actor.org.timezone,
  };
}

/**
 * Actor used by scheduled jobs (billing, reminders, hold expiry). It is labelled
 * as the system in the audit trail and is scoped to one organisation.
 */
export function systemActor(orgId: string, propertyIds: string[], timezone = "Asia/Kolkata"): ServiceActor {
  return {
    userId: null,
    label: "Scheduled job",
    role: "owner",
    orgId,
    permissions: permissionsForRole("owner"),
    propertyIds,
    timezone,
  };
}

export function requirePerm(ctx: ServiceContext, permission: Permission): void {
  if (!ctx.actor.permissions.has(permission)) {
    throw new AuthorizationError(
      `This action needs the "${permission}" permission, which your role does not have.`,
      { permission, role: ctx.actor.role },
    );
  }
}

export function hasPerm(ctx: ServiceContext, permission: Permission): boolean {
  return ctx.actor.permissions.has(permission);
}

export function assertProperty(ctx: ServiceContext, propertyId: string): void {
  if (!ctx.actor.propertyIds.includes(propertyId)) {
    throw new AuthorizationError("That property is outside your access.", { propertyId });
  }
}

/** The actor's "today", in the organisation's timezone. */
export function contextToday(ctx: ServiceContext): IsoDate {
  return todayIn(ctx.actor.timezone, ctx.now);
}

function isDatabase(handle: DbHandle): handle is Database {
  return typeof (handle as Database).transaction === "function";
}

/**
 * Runs `fn` inside a transaction, or joins the caller's transaction when the
 * context already has one. Services that must be atomic call this and never
 * manage transactions themselves.
 */
export async function withTransaction<T>(
  ctx: ServiceContext,
  fn: (ctx: ServiceContext) => Promise<T>,
): Promise<T> {
  if (!isDatabase(ctx.db)) return fn(ctx);
  return (ctx.db as Database).transaction(async (tx: Transaction) =>
    fn({ ...ctx, db: tx as DbHandle }),
  );
}
