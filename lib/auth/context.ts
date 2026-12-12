import { cache } from "react";
import { cookies } from "next/headers";

import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  memberships,
  membershipProperties,
  organizations,
  plans,
  properties,
  residents,
  subscriptions,
  users,
} from "@/lib/db/schema";
import type { OrgMode, RoleName, SubscriptionStatus } from "@/lib/domain/enums";
import { AuthenticationError, AuthorizationError } from "@/lib/errors";

import { permissionsForRole, type Permission } from "./permissions";
import { ORG_COOKIE, PROPERTY_COOKIE, resolveSession, SESSION_COOKIE } from "./session";

export interface ActorMembership {
  id: string;
  orgId: string;
  orgName: string;
  orgSlug: string;
  orgMode: OrgMode;
  role: RoleName;
  allProperties: boolean;
  propertyIds: string[];
}

export interface ActorProperty {
  id: string;
  name: string;
  code: string;
  city: string | null;
  timezone: string;
  archivedAt: Date | null;
}

export interface ActorSubscription {
  planCode: string;
  planName: string;
  status: SubscriptionStatus;
  bedQuota: number;
  propertyQuota: number;
  features: string[];
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
}

export interface Actor {
  sessionId: string;
  user: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
    isPlatformAdmin: boolean;
  };
  /** Every organisation this person belongs to, for the account switcher. */
  memberships: ActorMembership[];
  /** The membership the current request is acting under. */
  membership: ActorMembership | null;
  org: { id: string; name: string; slug: string; mode: OrgMode; timezone: string; isDemo: boolean } | null;
  role: RoleName | null;
  permissions: Set<Permission>;
  /** Properties this person may act on, archived ones included. */
  properties: ActorProperty[];
  activePropertyId: string | null;
  resident: { id: string; code: string; name: string; propertyId: string } | null;
  subscription: ActorSubscription | null;
}

/**
 * Resolves who is making the request and what they may act on.
 *
 * Deliberately recomputed from the database on every request (memoised per
 * request by `cache`) rather than trusted from the cookie, so revoking a
 * membership or a session takes effect on the next navigation.
 */
export const getActor = cache(async (): Promise<Actor | null> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const db = await getDb();
  const session = await resolveSession(db, token);
  if (!session) return null;

  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      isPlatformAdmin: users.isPlatformAdmin,
    })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);

  if (!user) return null;

  const membershipRows = await db
    .select({
      id: memberships.id,
      orgId: memberships.orgId,
      role: memberships.role,
      allProperties: memberships.allProperties,
      orgName: organizations.name,
      orgSlug: organizations.slug,
      orgMode: organizations.mode,
      orgTimezone: organizations.timezone,
      orgIsDemo: organizations.isDemo,
    })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .where(and(eq(memberships.userId, user.id), isNull(memberships.revokedAt)))
    .orderBy(asc(organizations.name));

  const scopeRows = membershipRows.length
    ? await db
        .select({
          membershipId: membershipProperties.membershipId,
          propertyId: membershipProperties.propertyId,
        })
        .from(membershipProperties)
        .where(
          inArray(
            membershipProperties.membershipId,
            membershipRows.map((row) => row.id),
          ),
        )
    : [];

  const actorMemberships: ActorMembership[] = membershipRows.map((row) => ({
    id: row.id,
    orgId: row.orgId,
    orgName: row.orgName,
    orgSlug: row.orgSlug,
    orgMode: row.orgMode,
    role: row.role,
    allProperties: row.allProperties,
    propertyIds: scopeRows.filter((scope) => scope.membershipId === row.id).map((s) => s.propertyId),
  }));

  const requestedOrgId = jar.get(ORG_COOKIE)?.value;
  const membership =
    actorMemberships.find((entry) => entry.orgId === requestedOrgId) ?? actorMemberships[0] ?? null;

  const base: Actor = {
    sessionId: session.sessionId,
    user,
    memberships: actorMemberships,
    membership,
    org: null,
    role: membership?.role ?? null,
    permissions: membership ? permissionsForRole(membership.role) : new Set<Permission>(),
    properties: [],
    activePropertyId: null,
    resident: null,
    subscription: null,
  };

  if (user.isPlatformAdmin) {
    base.permissions = new Set([...base.permissions, "platform:manage", "platform:support"]);
  }

  if (!membership) return base;

  const orgRow = membershipRows.find((row) => row.orgId === membership.orgId)!;
  base.org = {
    id: membership.orgId,
    name: orgRow.orgName,
    slug: orgRow.orgSlug,
    mode: orgRow.orgMode,
    timezone: orgRow.orgTimezone,
    isDemo: orgRow.orgIsDemo,
  };

  const orgProperties = await db
    .select({
      id: properties.id,
      name: properties.name,
      code: properties.code,
      city: properties.city,
      timezone: properties.timezone,
      archivedAt: properties.archivedAt,
    })
    .from(properties)
    .where(eq(properties.orgId, membership.orgId))
    .orderBy(asc(properties.name));

  base.properties = membership.allProperties
    ? orgProperties
    : orgProperties.filter((property) => membership.propertyIds.includes(property.id));

  const requestedPropertyId = jar.get(PROPERTY_COOKIE)?.value;
  const active =
    base.properties.find((property) => property.id === requestedPropertyId) ??
    base.properties.find((property) => !property.archivedAt) ??
    base.properties[0];
  base.activePropertyId = active?.id ?? null;

  if (membership.role === "resident") {
    const [resident] = await db
      .select({
        id: residents.id,
        code: residents.code,
        name: residents.name,
        propertyId: residents.propertyId,
      })
      .from(residents)
      .where(and(eq(residents.userId, user.id), eq(residents.orgId, membership.orgId)))
      .limit(1);
    base.resident = resident ?? null;
    if (resident) base.activePropertyId = resident.propertyId;
  }

  const [subscription] = await db
    .select({
      planCode: subscriptions.planCode,
      planName: plans.name,
      status: subscriptions.status,
      bedQuota: subscriptions.bedQuota,
      propertyQuota: subscriptions.propertyQuota,
      features: plans.features,
      trialEndsAt: subscriptions.trialEndsAt,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      graceEndsAt: subscriptions.graceEndsAt,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.code, subscriptions.planCode))
    .where(eq(subscriptions.orgId, membership.orgId))
    .limit(1);

  base.subscription = subscription ?? null;

  return base;
});

export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw new AuthenticationError();
  return actor;
}

/** An actor that is acting inside an organisation (not a bare platform login). */
export async function requireMember(): Promise<Actor & { membership: ActorMembership; org: NonNullable<Actor["org"]> }> {
  const actor = await requireActor();
  if (!actor.membership || !actor.org) {
    throw new AuthorizationError("This account is not linked to an organisation yet.");
  }
  return actor as Actor & { membership: ActorMembership; org: NonNullable<Actor["org"]> };
}

export function can(actor: Actor | null, permission: Permission): boolean {
  return Boolean(actor?.permissions.has(permission));
}

export function canAny(actor: Actor | null, permissions: Permission[]): boolean {
  return permissions.some((permission) => can(actor, permission));
}

export function requirePermission(actor: Actor | null, permission: Permission): void {
  if (!actor) throw new AuthenticationError();
  if (!actor.permissions.has(permission)) {
    throw new AuthorizationError(
      `This action needs the "${permission}" permission, which your role does not have.`,
      { permission, role: actor.role },
    );
  }
}

/** Property-level scope check; every service call that touches a property uses it. */
export function assertPropertyAccess(actor: Actor, propertyId: string): void {
  const allowed = actor.properties.some((property) => property.id === propertyId);
  if (!allowed) {
    throw new AuthorizationError("That property is outside your access.", { propertyId });
  }
}

export function scopedPropertyIds(actor: Actor): string[] {
  return actor.properties.map((property) => property.id);
}

export function activeProperty(actor: Actor): ActorProperty | null {
  return actor.properties.find((property) => property.id === actor.activePropertyId) ?? null;
}

/** Plan feature gate (FR-17). Security and export are never gated. */
export function hasFeature(actor: Actor | null, feature: string): boolean {
  return Boolean(actor?.subscription?.features.includes(feature));
}
