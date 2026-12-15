import { createHash, randomBytes } from "node:crypto";

import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { checkPasswordPolicy, hashPassword, verifyPassword } from "@/lib/auth/password";
import { revokeAllSessionsForUser } from "@/lib/auth/session";
import type { Database, DbHandle } from "@/lib/db/client";
import {
  memberships,
  membershipProperties,
  organizations,
  plans,
  properties,
  loginAttempts,
  subscriptions,
  users,
} from "@/lib/db/schema";
import { INVITABLE_ROLES, ORG_MODES, type RoleName } from "@/lib/domain/enums";
import { AppError, AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

import { recordAudit } from "./audit";
import { assertProperty, requirePerm, withTransaction, type ServiceContext } from "./context";

const TRIAL_DAYS = 14;
const TRIAL_PLAN = "starter";

export const registrationSchema = z.object({
  organisationName: z.string().trim().min(2, "Enter your organisation name").max(120),
  mode: z.enum(ORG_MODES),
  propertyName: z.string().trim().min(2, "Enter the first property name").max(120),
  city: z.string().trim().max(80).optional().or(z.literal("")),
  contactName: z.string().trim().min(2, "Enter your name").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s()]{8,20}$/, "Enter a valid phone number")
    .optional()
    .or(z.literal("")),
  password: z.string().min(1, "Choose a password"),
});

export type RegistrationInput = z.infer<typeof registrationSchema>;

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "org";
}

async function uniqueSlug(db: DbHandle, base: string): Promise<string> {
  const slug = slugify(base);
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const candidate = attempt === 0 ? slug : `${slug}-${attempt + 1}`;
    const [existing] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, candidate))
      .limit(1);
    if (!existing) return candidate;
  }
  return `${slug}-${randomBytes(3).toString("hex")}`;
}

function propertyCodeFrom(name: string): string {
  const letters = name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  const initials = letters.map((word) => word[0]).join("").slice(0, 3);
  return initials.length >= 2 ? initials : (letters[0] ?? "PROP").slice(0, 4);
}

export interface RegistrationResult {
  userId: string;
  orgId: string;
  propertyId: string;
}

/**
 * Creates an organisation with its first property, an owner membership and a
 * trial subscription (FR-01). Everything happens in one transaction: a failure
 * part way through must not leave a half-built account behind.
 */
export async function registerOrganization(
  db: Database,
  input: RegistrationInput,
): Promise<RegistrationResult> {
  const parsed = registrationSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const policy = checkPasswordPolicy(data.password);
  if (!policy.ok) {
    throw new ValidationError(policy.message!, { password: policy.message! });
  }

  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1);
  if (existingUser) {
    throw new ConflictError("An account with that email already exists. Try signing in instead.", {
      field: "email",
    });
  }

  const slug = await uniqueSlug(db, data.organisationName);
  const passwordHash = await hashPassword(data.password);
  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 86_400_000);

  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        email: data.email,
        name: data.contactName,
        phone: data.phone || null,
        passwordHash,
      })
      .returning({ id: users.id });

    const [org] = await tx
      .insert(organizations)
      .values({ name: data.organisationName, slug, mode: data.mode })
      .returning({ id: organizations.id });

    const [property] = await tx
      .insert(properties)
      .values({
        orgId: org.id,
        name: data.propertyName,
        code: propertyCodeFrom(data.propertyName),
        city: data.city || null,
        contactEmail: data.email,
        contactPhone: data.phone || null,
      })
      .returning({ id: properties.id });

    await tx.insert(memberships).values({
      userId: user.id,
      orgId: org.id,
      role: "owner",
      allProperties: true,
      acceptedAt: new Date(),
    });

    const [plan] = await tx
      .select({ bedQuota: plans.bedQuota, propertyQuota: plans.propertyQuota })
      .from(plans)
      .where(eq(plans.code, TRIAL_PLAN))
      .limit(1);

    await tx.insert(subscriptions).values({
      orgId: org.id,
      planCode: TRIAL_PLAN,
      status: "trialing",
      trialEndsAt,
      bedQuota: plan?.bedQuota ?? 50,
      propertyQuota: plan?.propertyQuota ?? 1,
    });

    return { userId: user.id, orgId: org.id, propertyId: property.id };
  });
}

export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const output: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!output[key]) output[key] = issue.message;
  }
  return output;
}

/* ------------------------------------------------------------------ *
 * Sign-in
 * ------------------------------------------------------------------ */

const ATTEMPT_WINDOW_MS = 15 * 60_000;
const LOCKOUT_MS = 15 * 60_000;
const EMAIL_ATTEMPT_LIMIT = 8;
const ADDRESS_ATTEMPT_LIMIT = 20;

function attemptKey(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function isLocked(db: DbHandle, keys: string[]): Promise<boolean> {
  if (keys.length === 0) return false;
  const rows = await db
    .select({ lockedUntil: loginAttempts.lockedUntil })
    .from(loginAttempts)
    .where(sql`${loginAttempts.keyHash} in (${sql.join(keys.map((key) => sql`${key}`), sql`, `)})`);
  const now = Date.now();
  return rows.some((row) => row.lockedUntil !== null && row.lockedUntil.getTime() > now);
}

async function recordFailedAttempt(
  db: DbHandle,
  key: string,
  limit: number,
  now: Date,
): Promise<void> {
  const resetBefore = new Date(now.getTime() - ATTEMPT_WINDOW_MS);
  const lockedUntil = new Date(now.getTime() + LOCKOUT_MS);
  await db
    .insert(loginAttempts)
    .values({
      keyHash: key,
      failureCount: 1,
      windowStartedAt: now,
      lockedUntil: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: loginAttempts.keyHash,
      set: {
        failureCount: sql`CASE WHEN ${loginAttempts.windowStartedAt} <= ${resetBefore} THEN 1 ELSE ${loginAttempts.failureCount} + 1 END`,
        windowStartedAt: sql`CASE WHEN ${loginAttempts.windowStartedAt} <= ${resetBefore} THEN ${now} ELSE ${loginAttempts.windowStartedAt} END`,
        lockedUntil: sql`CASE
          WHEN ${loginAttempts.windowStartedAt} <= ${resetBefore} THEN NULL
          WHEN ${loginAttempts.failureCount} + 1 >= ${limit} THEN ${lockedUntil}
          ELSE ${loginAttempts.lockedUntil}
        END`,
        updatedAt: now,
      },
    });
}

export async function authenticate(
  db: DbHandle,
  email: string,
  password: string,
  clientAddress?: string | null,
): Promise<{ userId: string; name: string }> {
  const normalised = email.trim().toLowerCase();
  const emailKey = attemptKey(`email:${normalised}`);
  const addressKey = clientAddress?.trim()
    ? attemptKey(`address:${clientAddress.trim()}`)
    : null;
  const keys = [emailKey, ...(addressKey ? [addressKey] : [])];

  if (await isLocked(db, keys)) {
    throw new AppError("validation_failed", "Too many attempts. Please wait a few minutes and try again.", {
      status: 429,
    });
  }

  const [user] = await db
    .select({ id: users.id, name: users.name, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, normalised))
    .limit(1);

  // The same message is returned whether the email or the password is wrong, so
  // the form cannot be used to discover which addresses have accounts.
  const invalid = new ValidationError("Email or password is incorrect.", {
    password: "Email or password is incorrect.",
  });

  if (!user) {
    const now = new Date();
    await recordFailedAttempt(db, emailKey, EMAIL_ATTEMPT_LIMIT, now);
    if (addressKey) await recordFailedAttempt(db, addressKey, ADDRESS_ATTEMPT_LIMIT, now);
    // Spend roughly the same time as a real verification would.
    await verifyPassword(password, "scrypt$16384$8$1$AAAA$AAAA");
    throw invalid;
  }

  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    const now = new Date();
    await recordFailedAttempt(db, emailKey, EMAIL_ATTEMPT_LIMIT, now);
    if (addressKey) await recordFailedAttempt(db, addressKey, ADDRESS_ATTEMPT_LIMIT, now);
    throw invalid;
  }

  await db.delete(loginAttempts).where(eq(loginAttempts.keyHash, emailKey));
  return { userId: user.id, name: user.name };
}

/* ------------------------------------------------------------------ *
 * Staff access (FR-14)
 * ------------------------------------------------------------------ */

export const staffInviteSchema = z.object({
  name: z.string().trim().min(2, "Enter the staff member's name").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  phone: z.string().trim().max(20).optional().or(z.literal("")),
  role: z.enum(INVITABLE_ROLES as [RoleName, ...RoleName[]]),
  allProperties: z.boolean().default(false),
  propertyIds: z.array(z.string().uuid()).default([]),
});

export type StaffInviteInput = z.input<typeof staffInviteSchema>;

export interface StaffInviteResult {
  membershipId: string;
  userId: string;
  /** Returned once so the owner can pass it on; never stored in plain text. */
  temporaryPassword: string | null;
  existingUser: boolean;
}

/**
 * Invites one staff member to one or more properties.
 *
 * There is no shared account: the invite always resolves to a named user. Mail
 * delivery is not configured in this build, so the temporary password is
 * returned to the inviter once and never shown again.
 */
export async function inviteStaff(
  ctx: ServiceContext,
  input: StaffInviteInput,
): Promise<StaffInviteResult> {
  requirePerm(ctx, "staff:manage");

  const parsed = staffInviteSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  if (!data.allProperties && data.propertyIds.length === 0) {
    throw new ValidationError("Choose at least one property, or grant access to all of them.", {
      propertyIds: "Choose at least one property.",
    });
  }
  for (const propertyId of data.propertyIds) assertProperty(ctx, propertyId);

  return withTransaction(ctx, async (tx) => {
    const [existing] = await tx.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.email, data.email))
      .limit(1);

    let userId = existing?.id;
    let temporaryPassword: string | null = null;

    if (!userId) {
      temporaryPassword = `${randomBytes(6).toString("base64url")}-${randomBytes(3).toString("base64url")}`;
      const [created] = await tx.db
        .insert(users)
        .values({
          email: data.email,
          name: data.name,
          phone: data.phone || null,
          passwordHash: await hashPassword(temporaryPassword),
        })
        .returning({ id: users.id });
      userId = created.id;
    } else {
      const [duplicate] = await tx.db
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.orgId, ctx.actor.orgId),
            isNull(memberships.revokedAt),
          ),
        )
        .limit(1);
      if (duplicate) {
        throw new ConflictError("That person already has access to this organisation.", {
          field: "email",
        });
      }
    }

    const [membership] = await tx.db
      .insert(memberships)
      .values({
        userId,
        orgId: ctx.actor.orgId,
        role: data.role,
        allProperties: data.allProperties,
        invitedBy: ctx.actor.userId,
        invitedAt: ctx.now,
        acceptedAt: ctx.now,
      })
      .returning({ id: memberships.id });

    if (!data.allProperties) {
      await tx.db.insert(membershipProperties).values(
        data.propertyIds.map((propertyId) => ({ membershipId: membership.id, propertyId })),
      );
    }

    await recordAudit(tx, {
      action: "staff.invited",
      entity: "membership",
      entityId: membership.id,
      after: {
        email: data.email,
        role: data.role,
        allProperties: data.allProperties,
        propertyIds: data.propertyIds,
      },
    });

    return {
      membershipId: membership.id,
      userId,
      temporaryPassword,
      existingUser: Boolean(existing),
    };
  });
}

/**
 * Ends a staff member's access. Revoking the membership also revokes their
 * sessions, so an open browser tab stops working immediately (FR-14).
 */
export async function revokeStaffAccess(
  ctx: ServiceContext,
  membershipId: string,
  reason?: string,
): Promise<void> {
  requirePerm(ctx, "staff:manage");

  const [membership] = await ctx.db
    .select({
      id: memberships.id,
      userId: memberships.userId,
      role: memberships.role,
      orgId: memberships.orgId,
      revokedAt: memberships.revokedAt,
    })
    .from(memberships)
    .where(and(eq(memberships.id, membershipId), eq(memberships.orgId, ctx.actor.orgId)))
    .limit(1);

  if (!membership) throw new NotFoundError("That staff member is not in this organisation.");
  if (membership.revokedAt) return;
  if (membership.userId === ctx.actor.userId) {
    throw new AuthorizationError("You cannot revoke your own access.");
  }

  if (membership.role === "owner") {
    const [{ count }] = await ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(memberships)
      .where(
        and(
          eq(memberships.orgId, ctx.actor.orgId),
          eq(memberships.role, "owner"),
          isNull(memberships.revokedAt),
          ne(memberships.id, membership.id),
        ),
      );
    if (Number(count) === 0) {
      throw new ConflictError("Add another owner before removing the last one.");
    }
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(memberships)
      .set({ revokedAt: tx.now })
      .where(eq(memberships.id, membership.id));

    // Other organisations the person belongs to keep working, so only sessions
    // are revoked when this was their only membership.
    const remaining = await tx.db
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, membership.userId), isNull(memberships.revokedAt)));
    if (remaining.length === 0) {
      await revokeAllSessionsForUser(tx.db, membership.userId);
    }

    await recordAudit(tx, {
      action: "staff.revoked",
      entity: "membership",
      entityId: membership.id,
      reason: reason ?? null,
      before: { role: membership.role, revokedAt: null },
      after: { revokedAt: tx.now },
    });
  });
}

export interface StaffRow {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  phone: string | null;
  role: RoleName;
  allProperties: boolean;
  propertyIds: string[];
  invitedAt: Date | null;
  revokedAt: Date | null;
  lastLoginAt: Date | null;
}

export async function listStaff(ctx: ServiceContext): Promise<StaffRow[]> {
  requirePerm(ctx, "staff:read");

  const rows = await ctx.db
    .select({
      membershipId: memberships.id,
      userId: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      role: memberships.role,
      allProperties: memberships.allProperties,
      invitedAt: memberships.invitedAt,
      revokedAt: memberships.revokedAt,
      lastLoginAt: users.lastLoginAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.orgId, ctx.actor.orgId))
    .orderBy(asc(memberships.revokedAt), desc(memberships.createdAt));

  const scopes = rows.length
    ? await ctx.db
        .select({
          membershipId: membershipProperties.membershipId,
          propertyId: membershipProperties.propertyId,
        })
        .from(membershipProperties)
    : [];

  return rows.map((row) => ({
    ...row,
    propertyIds: scopes
      .filter((scope) => scope.membershipId === row.membershipId)
      .map((scope) => scope.propertyId),
  }));
}

/** Staff who can be assigned maintenance work in the current scope. */
export async function listAssignableStaff(ctx: ServiceContext) {
  const rows = await ctx.db
    .select({
      userId: users.id,
      name: users.name,
      role: memberships.role,
      allProperties: memberships.allProperties,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, ctx.actor.orgId), isNull(memberships.revokedAt)))
    .orderBy(asc(users.name));

  return rows.filter((row) => row.role !== "resident" && row.role !== "guardian");
}
