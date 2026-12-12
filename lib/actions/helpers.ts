import { requireMember, type Actor } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { actorFromSession, serviceContext, type ServiceContext } from "@/lib/services/context";
import { subscriptions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * Builds the service context for the signed-in person. Server actions call this
 * rather than touching the database directly, so every mutation goes through the
 * same permission and scope checks as the rest of the product.
 */
export async function contextFromSession(): Promise<{ ctx: ServiceContext; actor: Actor }> {
  const actor = await requireMember();
  const db = await getDb();
  return { ctx: serviceContext(db, actorFromSession(actor)), actor };
}

/**
 * Same, but refuses when the subscription has lapsed (FR-17).
 *
 * A suspended or closed account stays fully readable and exportable — only new
 * writes are blocked, so nobody's records are held hostage.
 */
export async function writableContextFromSession(): Promise<{ ctx: ServiceContext; actor: Actor }> {
  const { ctx, actor } = await contextFromSession();

  const [subscription] = await ctx.db
    .select({ status: subscriptions.status })
    .from(subscriptions)
    .where(eq(subscriptions.orgId, ctx.actor.orgId))
    .limit(1);

  if (subscription && (subscription.status === "suspended" || subscription.status === "closed")) {
    throw new AppError(
      "subscription_inactive",
      "This account is read-only because the subscription has lapsed. Your records and exports are still available.",
      { status: 402 },
    );
  }

  return { ctx, actor };
}

/** The property the action applies to: the one passed in, or the active one. */
export function resolvePropertyId(actor: Actor, provided?: string | null): string {
  const candidate = provided?.trim() || actor.activePropertyId;
  if (!candidate) {
    throw new AppError("validation_failed", "Choose a property first.", { status: 422 });
  }
  return candidate;
}
