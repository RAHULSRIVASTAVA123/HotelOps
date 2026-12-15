import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import { and, eq, isNull, lt } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { loginAttempts, organizations, properties } from "@/lib/db/schema";
import { expireHolds } from "@/lib/services/allocations";
import { applyLateFees } from "@/lib/services/billing";
import { serviceContext, systemActor } from "@/lib/services/context";
import { dispatchQueuedNotifications, queueDuesReminders } from "@/lib/services/notifications";

export const maxDuration = 60;

/**
 * The daily job.
 *
 * Everything it does is safe to repeat: expired holds are already cancelled,
 * a late fee is charged once per invoice, and a reminder is queued once per
 * invoice per day. So a retry, a double schedule or a manual run costs nothing.
 */
export async function POST(request: Request) {
  if (!authorised(request)) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const db = await getDb();
  const started = Date.now();

  await db
    .delete(loginAttempts)
    .where(lt(loginAttempts.updatedAt, new Date(Date.now() - 24 * 60 * 60 * 1000)));

  const orgs = await db.select({ id: organizations.id, timezone: organizations.timezone }).from(organizations);

  const summary = {
    organisations: 0,
    holdsReleased: 0,
    lateFeesApplied: 0,
    remindersQueued: 0,
    notificationsSent: 0,
  };

  for (const org of orgs) {
    const propertyRows = await db
      .select({ id: properties.id })
      .from(properties)
      .where(and(eq(properties.orgId, org.id), isNull(properties.archivedAt)));

    if (propertyRows.length === 0) continue;

    const propertyIds = propertyRows.map((row) => row.id);
    const ctx = serviceContext(db, systemActor(org.id, propertyIds, org.timezone));

    summary.organisations += 1;
    summary.holdsReleased += await expireHolds(ctx);

    for (const propertyId of propertyIds) {
      const fees = await applyLateFees(ctx, propertyId);
      summary.lateFeesApplied += fees.applied;

      const reminders = await queueDuesReminders(ctx, propertyId, ["in_app"]);
      summary.remindersQueued += reminders.queued;
    }

    const dispatched = await dispatchQueuedNotifications(ctx);
    summary.notificationsSent += dispatched.sent;
  }

  return NextResponse.json({ ...summary, durationMs: Date.now() - started });
}

/** Vercel's scheduler sends the secret as a bearer token; GET is allowed too. */
export async function GET(request: Request) {
  return POST(request);
}

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();

  // Without a secret configured the job is only reachable in development.
  if (!secret) return process.env.NODE_ENV !== "production";

  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const given = Buffer.from(header);
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}
