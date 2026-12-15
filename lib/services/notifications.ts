import { and, asc, count, desc, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";

import {
  announcements,
  invoices,
  memberships,
  notifications,
  properties,
  residents,
  users,
} from "@/lib/db/schema";
import { formatIsoDate, type IsoDate } from "@/lib/domain/dates";
import {
  NOTIFICATION_CHANNELS,
  ROLE_LABELS,
  type NotificationChannel,
  type RoleName,
} from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { NotFoundError, ValidationError } from "@/lib/errors";

import { fieldErrorsFrom } from "./accounts";
import { recordAudit } from "./audit";
import {
  assertProperty,
  contextToday,
  requirePerm,
  withTransaction,
  type ServiceContext,
} from "./context";

export type Notification = typeof notifications.$inferSelect;
export type Announcement = typeof announcements.$inferSelect;

export interface QueueInput {
  residentId?: string | null;
  userId?: string | null;
  announcementId?: string | null;
  channel: NotificationChannel;
  template: string;
  subject: string;
  body: string;
  /** Identity of the event this message is about; a repeat is suppressed. */
  dedupeKey: string;
  scheduledFor?: Date;
}

/**
 * Queues one message.
 *
 * The dedupe key is unique per organisation, so a reminder job that runs twice,
 * or an announcement that is resent, does not produce two messages for the same
 * event (FR-13).
 */
export async function queueNotification(
  ctx: ServiceContext,
  input: QueueInput,
): Promise<{ queued: boolean; notification?: Notification }> {
  const rows = await ctx.db
    .insert(notifications)
    .values({
      orgId: ctx.actor.orgId,
      residentId: input.residentId ?? null,
      userId: input.userId ?? null,
      announcementId: input.announcementId ?? null,
      channel: input.channel,
      template: input.template,
      subject: input.subject,
      body: input.body,
      dedupeKey: input.dedupeKey,
      status: "queued",
      scheduledFor: input.scheduledFor ?? ctx.now,
    })
    .onConflictDoNothing({ target: [notifications.orgId, notifications.dedupeKey] })
    .returning();

  return rows.length > 0 ? { queued: true, notification: rows[0] } : { queued: false };
}

export interface DispatchResult {
  sent: number;
  failed: number;
  suppressed: number;
}

/**
 * Works through the queue.
 *
 * In-app messages are delivered here and now. Email and WhatsApp have no
 * provider configured in this build, so they are marked as sent through the
 * simulated channel and the interface says so: what is being demonstrated is
 * the delivery record, not a mail server. A recipient with no address on file
 * is recorded as failed, which is what the delivery log is for.
 */
export async function dispatchQueuedNotifications(
  ctx: ServiceContext,
  limit = 200,
): Promise<DispatchResult> {
  const due = await ctx.db
    .select({
      id: notifications.id,
      channel: notifications.channel,
      residentId: notifications.residentId,
      userId: notifications.userId,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, ctx.actor.orgId),
        eq(notifications.status, "queued"),
        lte(notifications.scheduledFor, ctx.now),
      ),
    )
    .orderBy(asc(notifications.scheduledFor))
    .limit(limit);

  const result: DispatchResult = { sent: 0, failed: 0, suppressed: 0 };
  if (due.length === 0) return result;

  for (const message of due) {
    let failure: string | null = null;

    if (message.channel === "email") {
      const address = await resolveEmail(ctx, message.residentId, message.userId);
      if (!address) failure = "No email address on file";
    }
    if (message.channel === "whatsapp") {
      const phone = await resolvePhone(ctx, message.residentId, message.userId);
      if (!phone) failure = "No phone number on file";
    }

    await ctx.db
      .update(notifications)
      .set(
        failure
          ? { status: "failed", failureReason: failure }
          : { status: "sent", sentAt: ctx.now, failureReason: null },
      )
      .where(eq(notifications.id, message.id));

    if (failure) result.failed += 1;
    else result.sent += 1;
  }

  return result;
}

async function resolveEmail(
  ctx: ServiceContext,
  residentId: string | null,
  userId: string | null,
): Promise<string | null> {
  if (residentId) {
    const [row] = await ctx.db
      .select({ email: residents.email })
      .from(residents)
      .where(eq(residents.id, residentId))
      .limit(1);
    return row?.email ?? null;
  }
  if (userId) {
    const [row] = await ctx.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row?.email ?? null;
  }
  return null;
}

async function resolvePhone(
  ctx: ServiceContext,
  residentId: string | null,
  userId: string | null,
): Promise<string | null> {
  if (residentId) {
    const [row] = await ctx.db
      .select({ phone: residents.phone })
      .from(residents)
      .where(eq(residents.id, residentId))
      .limit(1);
    return row?.phone ?? null;
  }
  if (userId) {
    const [row] = await ctx.db
      .select({ phone: users.phone })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row?.phone ?? null;
  }
  return null;
}

export interface ReminderResult {
  queued: number;
  skipped: number;
}

/**
 * Queues a dues reminder for every overdue invoice (FR-13).
 *
 * One reminder per invoice per day: the dedupe key carries the date, so running
 * the job again on the same day adds nothing, and the resident is not messaged
 * twice about the same invoice.
 */
export async function queueDuesReminders(
  ctx: ServiceContext,
  propertyId: string,
  channels: NotificationChannel[] = ["in_app"],
): Promise<ReminderResult> {
  requirePerm(ctx, "announcement:manage");
  assertProperty(ctx, propertyId);

  const today = contextToday(ctx);

  const overdue = await ctx.db
    .select({
      invoiceId: invoices.id,
      number: invoices.number,
      dueDate: invoices.dueDate,
      totalPaise: invoices.totalPaise,
      paidPaise: invoices.paidPaise,
      residentId: invoices.residentId,
      residentName: residents.name,
      propertyName: properties.name,
    })
    .from(invoices)
    .innerJoin(residents, eq(residents.id, invoices.residentId))
    .innerJoin(properties, eq(properties.id, invoices.propertyId))
    .where(
      and(
        eq(invoices.propertyId, propertyId),
        inArray(invoices.status, ["issued", "part_paid"]),
        sql`${invoices.dueDate} < ${today}`,
        sql`${invoices.totalPaise} > ${invoices.paidPaise}`,
      ),
    );

  const result: ReminderResult = { queued: 0, skipped: 0 };

  await withTransaction(ctx, async (tx) => {
    for (const invoice of overdue) {
      const outstanding = invoice.totalPaise - invoice.paidPaise;
      for (const channel of channels) {
        const { queued } = await queueNotification(tx, {
          residentId: invoice.residentId,
          channel,
          template: "dues_reminder",
          subject: `Payment due: ${formatPaise(outstanding)}`,
          // Deliberately no amounts owed by other people and no document links:
          // a push preview should not leak anything confidential.
          body: `Invoice ${invoice.number} for ${invoice.propertyName} was due on ${formatIsoDate(
            invoice.dueDate as IsoDate,
          )}. ${formatPaise(outstanding)} is outstanding. You can pay from the resident portal.`,
          dedupeKey: `dues:${invoice.invoiceId}:${channel}:${today}`,
        });
        if (queued) result.queued += 1;
        else result.skipped += 1;
      }
    }

    if (result.queued > 0) {
      await recordAudit(tx, {
        action: "reminders.queued",
        entity: "notification",
        propertyId,
        after: { queued: result.queued, skipped: result.skipped, channels, asOf: today },
      });
    }
  });

  await dispatchQueuedNotifications(ctx);
  return result;
}

export const announcementSchema = z.object({
  propertyId: z.string().uuid().optional().or(z.literal("")),
  title: z.string().trim().min(4, "Give the notice a title").max(140),
  body: z.string().trim().min(5, "Write the notice").max(4000),
  audience: z.array(z.string()).min(1, "Choose who should receive this"),
  channels: z.array(z.enum(NOTIFICATION_CHANNELS)).min(1, "Choose at least one channel"),
  scheduledFor: z.string().optional().or(z.literal("")),
  sendNow: z.boolean().default(true),
});

export type AnnouncementInput = z.input<typeof announcementSchema>;

export const ANNOUNCEMENT_AUDIENCES: { value: string; label: string }[] = [
  { value: "resident", label: "Residents" },
  { value: "hostel_admin", label: ROLE_LABELS.hostel_admin },
  { value: "warden", label: ROLE_LABELS.warden },
  { value: "accountant", label: ROLE_LABELS.accountant },
  { value: "maintenance", label: ROLE_LABELS.maintenance },
  { value: "housekeeping", label: ROLE_LABELS.housekeeping },
  { value: "security", label: ROLE_LABELS.security },
];

/**
 * Creates an announcement and fans it out to the chosen audience (FR-13).
 * Scheduling it leaves the messages queued until the scheduled time.
 */
export async function createAnnouncement(
  ctx: ServiceContext,
  input: AnnouncementInput,
): Promise<{ announcement: Announcement; recipients: number }> {
  requirePerm(ctx, "announcement:manage");

  const parsed = announcementSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  if (data.propertyId) assertProperty(ctx, data.propertyId);

  const scheduledFor =
    !data.sendNow && data.scheduledFor ? new Date(data.scheduledFor) : ctx.now;
  if (Number.isNaN(scheduledFor.getTime())) {
    throw new ValidationError("Choose a valid date and time.", {
      scheduledFor: "That date could not be read.",
    });
  }

  return withTransaction(ctx, async (tx) => {
    const [announcement] = await tx.db
      .insert(announcements)
      .values({
        orgId: ctx.actor.orgId,
        propertyId: data.propertyId || null,
        title: data.title,
        body: data.body,
        audience: data.audience,
        channels: data.channels,
        status: data.sendNow ? "sent" : "scheduled",
        scheduledFor,
        sentAt: data.sendNow ? ctx.now : null,
        createdBy: ctx.actor.userId,
      })
      .returning();

    let recipients = 0;

    if (data.audience.includes("resident")) {
      const scope = data.propertyId ? [data.propertyId] : ctx.actor.propertyIds;
      const residentRows = scope.length
        ? await tx.db
            .select({ id: residents.id })
            .from(residents)
            .where(
              and(
                inArray(residents.propertyId, scope),
                inArray(residents.status, ["active", "notice", "reserved"]),
              ),
            )
        : [];

      for (const resident of residentRows) {
        for (const channel of data.channels) {
          const { queued } = await queueNotification(tx, {
            residentId: resident.id,
            announcementId: announcement.id,
            channel,
            template: "announcement",
            subject: data.title,
            body: data.body,
            dedupeKey: `announcement:${announcement.id}:resident:${resident.id}:${channel}`,
            scheduledFor,
          });
          if (queued) recipients += 1;
        }
      }
    }

    const staffRoles = data.audience.filter((role) => role !== "resident") as RoleName[];
    if (staffRoles.length > 0) {
      const staffRows = await tx.db
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(
          and(
            eq(memberships.orgId, ctx.actor.orgId),
            inArray(memberships.role, staffRoles),
            isNull(memberships.revokedAt),
          ),
        );

      for (const staff of staffRows) {
        for (const channel of data.channels) {
          const { queued } = await queueNotification(tx, {
            userId: staff.userId,
            announcementId: announcement.id,
            channel,
            template: "announcement",
            subject: data.title,
            body: data.body,
            dedupeKey: `announcement:${announcement.id}:user:${staff.userId}:${channel}`,
            scheduledFor,
          });
          if (queued) recipients += 1;
        }
      }
    }

    await tx.db
      .update(announcements)
      .set({ recipientCount: recipients })
      .where(eq(announcements.id, announcement.id));

    await recordAudit(tx, {
      action: data.sendNow ? "announcement.sent" : "announcement.scheduled",
      entity: "announcement",
      entityId: announcement.id,
      propertyId: data.propertyId || null,
      after: {
        title: data.title,
        audience: data.audience,
        channels: data.channels,
        recipients,
        scheduledFor: scheduledFor.toISOString(),
      },
    });

    return { announcement: { ...announcement, recipientCount: recipients }, recipients };
  });
}

export async function listAnnouncements(ctx: ServiceContext) {
  requirePerm(ctx, "announcement:read");

  const rows = await ctx.db
    .select({
      announcement: announcements,
      propertyName: properties.name,
      authorName: users.name,
      delivered: sql<number>`(
        select count(*) from notifications n
        where n.announcement_id = ${announcements.id} and n.status = 'sent'
      )::int`,
      failed: sql<number>`(
        select count(*) from notifications n
        where n.announcement_id = ${announcements.id} and n.status = 'failed'
      )::int`,
      queued: sql<number>`(
        select count(*) from notifications n
        where n.announcement_id = ${announcements.id} and n.status = 'queued'
      )::int`,
    })
    .from(announcements)
    .leftJoin(properties, eq(properties.id, announcements.propertyId))
    .leftJoin(users, eq(users.id, announcements.createdBy))
    .where(eq(announcements.orgId, ctx.actor.orgId))
    .orderBy(desc(announcements.createdAt))
    .limit(50);

  return rows.map((row) => ({
    ...row,
    delivered: Number(row.delivered),
    failed: Number(row.failed),
    queued: Number(row.queued),
  }));
}

/** The delivery log: what was sent, to whom, and what failed (FR-13). */
export async function listDeliveryLog(ctx: ServiceContext, limit = 60) {
  requirePerm(ctx, "announcement:delivery:read");

  return ctx.db
    .select({
      id: notifications.id,
      channel: notifications.channel,
      template: notifications.template,
      subject: notifications.subject,
      status: notifications.status,
      failureReason: notifications.failureReason,
      scheduledFor: notifications.scheduledFor,
      sentAt: notifications.sentAt,
      residentName: residents.name,
      userName: users.name,
    })
    .from(notifications)
    .leftJoin(residents, eq(residents.id, notifications.residentId))
    .leftJoin(users, eq(users.id, notifications.userId))
    .where(eq(notifications.orgId, ctx.actor.orgId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

/** Notices for one resident's portal, newest first. */
export async function listResidentNotifications(ctx: ServiceContext, residentId: string) {
  if (ctx.actor.residentId !== residentId) requirePerm(ctx, "announcement:read");

  return ctx.db
    .select({
      id: notifications.id,
      subject: notifications.subject,
      body: notifications.body,
      template: notifications.template,
      channel: notifications.channel,
      status: notifications.status,
      sentAt: notifications.sentAt,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.residentId, residentId),
        eq(notifications.channel, "in_app"),
        ne(notifications.status, "queued"),
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(50);
}

export async function markNotificationRead(
  ctx: ServiceContext,
  notificationId: string,
): Promise<void> {
  const [row] = await ctx.db
    .select({ id: notifications.id, residentId: notifications.residentId, userId: notifications.userId })
    .from(notifications)
    .where(and(eq(notifications.id, notificationId), eq(notifications.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!row) throw new NotFoundError("That notice no longer exists.");

  const isOwn =
    (row.residentId && row.residentId === ctx.actor.residentId) ||
    (row.userId && row.userId === ctx.actor.userId);
  if (!isOwn) return;

  await ctx.db
    .update(notifications)
    .set({ readAt: ctx.now })
    .where(eq(notifications.id, notificationId));
}

export async function unreadNotificationCount(
  ctx: ServiceContext,
  target: { residentId?: string | null; userId?: string | null },
): Promise<number> {
  const conditions = [
    eq(notifications.orgId, ctx.actor.orgId),
    eq(notifications.channel, "in_app"),
    isNull(notifications.readAt),
    eq(notifications.status, "sent"),
  ];
  if (target.residentId) conditions.push(eq(notifications.residentId, target.residentId));
  else if (target.userId) conditions.push(eq(notifications.userId, target.userId));
  else return 0;

  const [row] = await ctx.db
    .select({ total: count() })
    .from(notifications)
    .where(and(...conditions));
  return Number(row?.total ?? 0);
}
