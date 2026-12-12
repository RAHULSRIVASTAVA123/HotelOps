import { and, asc, count, desc, eq, isNull, sql } from "drizzle-orm";

import { beds, organizations, plans, properties, residents, subscriptions } from "@/lib/db/schema";
import type { SubscriptionStatus } from "@/lib/domain/enums";
import { ConflictError, NotFoundError, QuotaError } from "@/lib/errors";

import { recordAudit } from "./audit";
import { requirePerm, withTransaction, type ServiceContext } from "./context";

export type Subscription = typeof subscriptions.$inferSelect;

export interface SubscriptionOverview {
  subscription: Subscription;
  planName: string;
  planPricePaise: number;
  planFeatures: string[];
  isQuoteOnly: boolean;
  bedsUsed: number;
  propertiesUsed: number;
  residentsActive: number;
  trialDaysLeft: number | null;
  /** True when the account can still be written to. */
  writable: boolean;
  statusNote: string;
}

/**
 * Subscription state and the usage it is measured against (FR-17).
 *
 * A lapsed account becomes read-only rather than locked: records and exports
 * stay available, because the resident data is the customer's, not ours.
 */
export async function subscriptionOverview(ctx: ServiceContext): Promise<SubscriptionOverview> {
  requirePerm(ctx, "subscription:read");

  const [row] = await ctx.db
    .select({
      subscription: subscriptions,
      planName: plans.name,
      planPricePaise: plans.pricePaise,
      planFeatures: plans.features,
      isQuoteOnly: plans.isQuoteOnly,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.code, subscriptions.planCode))
    .where(eq(subscriptions.orgId, ctx.actor.orgId))
    .limit(1);

  if (!row) throw new NotFoundError("This organisation does not have a subscription yet.");

  const [bedRow] = await ctx.db
    .select({ total: count() })
    .from(beds)
    .where(eq(beds.orgId, ctx.actor.orgId));

  const [propertyRow] = await ctx.db
    .select({ total: count() })
    .from(properties)
    .where(and(eq(properties.orgId, ctx.actor.orgId), isNull(properties.archivedAt)));

  const [residentRow] = await ctx.db
    .select({ total: count() })
    .from(residents)
    .where(and(eq(residents.orgId, ctx.actor.orgId), eq(residents.status, "active")));

  const trialDaysLeft = row.subscription.trialEndsAt
    ? Math.max(
        Math.ceil((row.subscription.trialEndsAt.getTime() - ctx.now.getTime()) / 86_400_000),
        0,
      )
    : null;

  const writable = row.subscription.status !== "suspended" && row.subscription.status !== "closed";

  const statusNote =
    row.subscription.status === "trialing"
      ? trialDaysLeft === 0
        ? "Your trial has ended. Choose a plan to keep adding records."
        : `Trial — ${trialDaysLeft} day${trialDaysLeft === 1 ? "" : "s"} left.`
      : row.subscription.status === "grace"
        ? "Payment is overdue. The account stays usable during the grace period."
        : row.subscription.status === "suspended"
          ? "The account is read-only. Your records and exports are still available."
          : row.subscription.status === "closed"
            ? "This account is closed. Exports remain available under the retention policy."
            : "Active.";

  return {
    subscription: row.subscription,
    planName: row.planName,
    planPricePaise: row.planPricePaise,
    planFeatures: row.planFeatures,
    isQuoteOnly: row.isQuoteOnly,
    bedsUsed: Number(bedRow?.total ?? 0),
    propertiesUsed: Number(propertyRow?.total ?? 0),
    residentsActive: Number(residentRow?.total ?? 0),
    trialDaysLeft,
    writable,
    statusNote,
  };
}

/**
 * Moves the organisation to another plan. A downgrade is refused when current
 * usage would not fit, with the numbers in the message — the alternative is
 * silently hiding records the customer already has.
 */
export async function changePlan(
  ctx: ServiceContext,
  planCode: string,
): Promise<SubscriptionOverview> {
  requirePerm(ctx, "subscription:manage");

  const [plan] = await ctx.db.select().from(plans).where(eq(plans.code, planCode)).limit(1);
  if (!plan) throw new NotFoundError("That plan does not exist.");

  const overview = await subscriptionOverview(ctx);

  if (plan.isQuoteOnly) {
    throw new ConflictError(
      "The institutional plan is set up with a signed agreement. Raise a support case and we will arrange it.",
    );
  }
  if (overview.bedsUsed > plan.bedQuota) {
    throw new QuotaError(
      `You have ${overview.bedsUsed} beds and the ${plan.name} plan covers ${plan.bedQuota}. Remove beds first or choose a larger plan.`,
    );
  }
  if (overview.propertiesUsed > plan.propertyQuota) {
    throw new QuotaError(
      `You have ${overview.propertiesUsed} active properties and the ${plan.name} plan covers ${plan.propertyQuota}. Archive a property first or choose a larger plan.`,
    );
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(subscriptions)
      .set({
        planCode: plan.code,
        bedQuota: plan.bedQuota,
        propertyQuota: plan.propertyQuota,
        status: "active",
        trialEndsAt: null,
        graceEndsAt: null,
        currentPeriodEnd: new Date(ctx.now.getTime() + 30 * 86_400_000),
      })
      .where(eq(subscriptions.orgId, ctx.actor.orgId));

    await recordAudit(tx, {
      action: "subscription.plan_changed",
      entity: "subscription",
      entityId: overview.subscription.id,
      before: {
        planCode: overview.subscription.planCode,
        bedQuota: overview.subscription.bedQuota,
        status: overview.subscription.status,
      },
      after: { planCode: plan.code, bedQuota: plan.bedQuota, status: "active" },
    });
  });

  return subscriptionOverview(ctx);
}

/* ------------------------------------------------------------------ *
 * Platform administration
 * ------------------------------------------------------------------ */

export interface PlatformOrganisationRow {
  orgId: string;
  name: string;
  slug: string;
  mode: string;
  isDemo: boolean;
  createdAt: Date;
  planCode: string;
  planName: string;
  status: SubscriptionStatus;
  bedQuota: number;
  bedsUsed: number;
  propertiesUsed: number;
  residentsActive: number;
  trialEndsAt: Date | null;
}

export async function listPlatformOrganisations(
  ctx: ServiceContext,
): Promise<PlatformOrganisationRow[]> {
  requirePerm(ctx, "platform:manage");

  const rows = await ctx.db
    .select({
      orgId: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      mode: organizations.mode,
      isDemo: organizations.isDemo,
      createdAt: organizations.createdAt,
      planCode: subscriptions.planCode,
      planName: plans.name,
      status: subscriptions.status,
      bedQuota: subscriptions.bedQuota,
      trialEndsAt: subscriptions.trialEndsAt,
      bedsUsed: sql<number>`(select count(*) from beds where beds.org_id = ${organizations.id})::int`,
      propertiesUsed: sql<number>`(select count(*) from properties where properties.org_id = ${organizations.id} and properties.archived_at is null)::int`,
      residentsActive: sql<number>`(select count(*) from residents where residents.org_id = ${organizations.id} and residents.status = 'active')::int`,
    })
    .from(organizations)
    .leftJoin(subscriptions, eq(subscriptions.orgId, organizations.id))
    .leftJoin(plans, eq(plans.code, subscriptions.planCode))
    .orderBy(desc(organizations.createdAt));

  return rows.map((row) => ({
    ...row,
    planCode: row.planCode ?? "none",
    planName: row.planName ?? "No plan",
    status: (row.status ?? "closed") as SubscriptionStatus,
    bedQuota: row.bedQuota ?? 0,
    bedsUsed: Number(row.bedsUsed),
    propertiesUsed: Number(row.propertiesUsed),
    residentsActive: Number(row.residentsActive),
  }));
}

/** Platform-side status change, for example when payment fails. */
export async function setSubscriptionStatus(
  ctx: ServiceContext,
  orgId: string,
  status: SubscriptionStatus,
  reason: string,
): Promise<void> {
  requirePerm(ctx, "platform:manage");

  const [existing] = await ctx.db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.orgId, orgId))
    .limit(1);
  if (!existing) throw new NotFoundError("That organisation does not have a subscription.");

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(subscriptions)
      .set({
        status,
        graceEndsAt:
          status === "grace" ? new Date(tx.now.getTime() + 14 * 86_400_000) : existing.graceEndsAt,
        closedAt: status === "closed" ? tx.now : null,
      })
      .where(eq(subscriptions.orgId, orgId));

    await recordAudit(tx, {
      orgId,
      action: "subscription.status_changed",
      entity: "subscription",
      entityId: existing.id,
      reason,
      before: { status: existing.status },
      after: { status },
    });
  });
}

export async function platformPlans(ctx: ServiceContext) {
  requirePerm(ctx, "platform:manage");
  return ctx.db.select().from(plans).orderBy(asc(plans.sortOrder));
}
