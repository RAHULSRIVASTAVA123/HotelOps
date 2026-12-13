import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import {
  organizations,
  supportAccessGrants,
  supportCases,
  supportMessages,
  users,
} from "@/lib/db/schema";
import { SUPPORT_CASE_STATUSES, TICKET_PRIORITIES, type SupportCaseStatus } from "@/lib/domain/enums";
import { AuthorizationError, NotFoundError, ValidationError } from "@/lib/errors";

import { fieldErrorsFrom } from "./accounts";
import { recordAudit } from "./audit";
import { hasPerm, requirePerm, withTransaction, type ServiceContext } from "./context";
import { nextSupportCaseNumber } from "./numbering";

export type SupportCase = typeof supportCases.$inferSelect;

export const supportCaseSchema = z.object({
  subject: z.string().trim().min(5, "Summarise the problem").max(140),
  body: z.string().trim().min(10, "Describe what happened and what you expected").max(4000),
  priority: z.enum(TICKET_PRIORITIES).default("normal"),
});

export type SupportCaseInput = z.input<typeof supportCaseSchema>;

export async function createSupportCase(
  ctx: ServiceContext,
  input: SupportCaseInput,
): Promise<SupportCase> {
  requirePerm(ctx, "support:case_manage");

  const parsed = supportCaseSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  return withTransaction(ctx, async (tx) => {
    const number = await nextSupportCaseNumber(tx.db, ctx.actor.orgId);

    const [supportCase] = await tx.db
      .insert(supportCases)
      .values({
        orgId: ctx.actor.orgId,
        number,
        subject: data.subject,
        body: data.body,
        priority: data.priority,
        status: "open",
        createdBy: ctx.actor.userId,
      })
      .returning();

    await tx.db.insert(supportMessages).values({
      caseId: supportCase.id,
      authorUserId: ctx.actor.userId,
      authorLabel: ctx.actor.label,
      body: data.body,
    });

    await recordAudit(tx, {
      action: "support.case_created",
      entity: "support_case",
      entityId: supportCase.id,
      after: { number, subject: data.subject, priority: data.priority },
    });

    return supportCase;
  });
}

export async function addSupportMessage(
  ctx: ServiceContext,
  caseId: string,
  body: string,
): Promise<void> {
  if (!body.trim()) {
    throw new ValidationError("Write a message before sending.", { body: "A message is required." });
  }

  const supportCase = await loadSupportCase(ctx, caseId);

  await withTransaction(ctx, async (tx) => {
    await tx.db.insert(supportMessages).values({
      caseId: supportCase.id,
      authorUserId: ctx.actor.userId,
      authorLabel: hasPerm(ctx, "platform:support")
        ? `${ctx.actor.label} (support)`
        : ctx.actor.label,
      body: body.trim(),
    });

    await tx.db
      .update(supportCases)
      .set({
        status: hasPerm(ctx, "platform:support") ? "waiting" : "open",
      })
      .where(eq(supportCases.id, caseId));

    await recordAudit(tx, {
      orgId: supportCase.orgId,
      action: "support.message_added",
      entity: "support_case",
      entityId: caseId,
    });
  });
}

export async function setSupportCaseStatus(
  ctx: ServiceContext,
  caseId: string,
  status: SupportCaseStatus,
): Promise<void> {
  if (!SUPPORT_CASE_STATUSES.includes(status)) {
    throw new ValidationError("Choose a valid status.");
  }
  const supportCase = await loadSupportCase(ctx, caseId);

  // The customer can close their own case; anything else is support's call.
  if (!hasPerm(ctx, "platform:support") && status !== "closed") {
    throw new AuthorizationError("Only the support team can change a case to that status.");
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(supportCases)
      .set({
        status,
        resolvedAt: status === "resolved" || status === "closed" ? tx.now : null,
      })
      .where(eq(supportCases.id, caseId));

    await recordAudit(tx, {
      orgId: supportCase.orgId,
      action: "support.status_changed",
      entity: "support_case",
      entityId: caseId,
      before: { status: supportCase.status },
      after: { status },
    });
  });
}

async function loadSupportCase(ctx: ServiceContext, caseId: string): Promise<SupportCase> {
  const [supportCase] = await ctx.db
    .select()
    .from(supportCases)
    .where(eq(supportCases.id, caseId))
    .limit(1);
  if (!supportCase) throw new NotFoundError("That support case no longer exists.");

  if (hasPerm(ctx, "platform:support")) return supportCase;

  requirePerm(ctx, "support:case_manage");
  if (supportCase.orgId !== ctx.actor.orgId) {
    throw new AuthorizationError("That case belongs to another organisation.");
  }
  return supportCase;
}

export async function listSupportCases(ctx: ServiceContext, scope: "org" | "platform" = "org") {
  if (scope === "platform") requirePerm(ctx, "platform:support");
  else requirePerm(ctx, "support:case_manage");

  const rows = await ctx.db
    .select({
      supportCase: supportCases,
      organisationName: organizations.name,
      createdByName: users.name,
      messages: sql<number>`(select count(*) from support_messages m where m.case_id = ${supportCases.id})::int`,
    })
    .from(supportCases)
    .innerJoin(organizations, eq(organizations.id, supportCases.orgId))
    .leftJoin(users, eq(users.id, supportCases.createdBy))
    .where(scope === "platform" ? undefined : eq(supportCases.orgId, ctx.actor.orgId))
    .orderBy(desc(supportCases.createdAt))
    .limit(50);

  return rows.map((row) => ({ ...row, messages: Number(row.messages) }));
}

export async function getSupportCaseDetail(ctx: ServiceContext, caseId: string) {
  const supportCase = await loadSupportCase(ctx, caseId);

  const messages = await ctx.db
    .select()
    .from(supportMessages)
    .where(eq(supportMessages.caseId, caseId))
    .orderBy(asc(supportMessages.createdAt));

  const [organisation] = await ctx.db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, supportCase.orgId))
    .limit(1);

  return { supportCase, messages, organisationName: organisation?.name ?? "" };
}

/* ------------------------------------------------------------------ *
 * Time-limited support access (FR-17)
 * ------------------------------------------------------------------ */

export const accessGrantSchema = z.object({
  orgId: z.string().uuid(),
  reason: z.string().trim().min(10, "Record why access is needed").max(300),
  hours: z.coerce.number().int().min(1).max(72).default(8),
});

/**
 * Grants a platform operator temporary access to one organisation.
 *
 * There is no standing impersonation: a grant names the operator, the reason
 * and an expiry, and it is written to the audit trail of the organisation it
 * affects, so the customer can see it.
 */
export async function grantSupportAccess(
  ctx: ServiceContext,
  input: z.input<typeof accessGrantSchema>,
): Promise<void> {
  requirePerm(ctx, "platform:support");

  const parsed = accessGrantSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  if (!ctx.actor.userId) throw new AuthorizationError("A support grant needs a named operator.");

  const expiresAt = new Date(ctx.now.getTime() + data.hours * 3_600_000);

  await withTransaction(ctx, async (tx) => {
    await tx.db.insert(supportAccessGrants).values({
      orgId: data.orgId,
      platformUserId: ctx.actor.userId!,
      reason: data.reason,
      grantedBy: ctx.actor.userId,
      expiresAt,
    });

    await recordAudit(tx, {
      orgId: data.orgId,
      action: "support.access_granted",
      entity: "support_access_grant",
      reason: data.reason,
      after: { expiresAt: expiresAt.toISOString(), hours: data.hours },
    });
  });
}

export async function revokeSupportAccess(ctx: ServiceContext, grantId: string): Promise<void> {
  requirePerm(ctx, "platform:support");

  const [grant] = await ctx.db
    .select()
    .from(supportAccessGrants)
    .where(eq(supportAccessGrants.id, grantId))
    .limit(1);
  if (!grant) throw new NotFoundError("That grant no longer exists.");

  await withTransaction(ctx, async (tx) => {
    await tx.db
      .update(supportAccessGrants)
      .set({ revokedAt: tx.now })
      .where(eq(supportAccessGrants.id, grantId));

    await recordAudit(tx, {
      orgId: grant.orgId,
      action: "support.access_revoked",
      entity: "support_access_grant",
      entityId: grantId,
    });
  });
}

export async function listSupportGrants(
  ctx: ServiceContext,
  orgId?: string,
  options: { liveOnly?: boolean } = {},
) {
  const rows = await ctx.db
    .select({
      grant: supportAccessGrants,
      organisationName: organizations.name,
      operatorName: users.name,
    })
    .from(supportAccessGrants)
    .innerJoin(organizations, eq(organizations.id, supportAccessGrants.orgId))
    .innerJoin(users, eq(users.id, supportAccessGrants.platformUserId))
    .where(orgId ? eq(supportAccessGrants.orgId, orgId) : undefined)
    .orderBy(desc(supportAccessGrants.createdAt))
    .limit(50);

  if (!options.liveOnly) return rows;
  return rows.filter(
    (row) => !row.grant.revokedAt && row.grant.expiresAt.getTime() > ctx.now.getTime(),
  );
}

/** Live grants for an organisation, shown to the customer in settings. */
export async function activeSupportGrants(ctx: ServiceContext) {
  return ctx.db
    .select({
      grant: supportAccessGrants,
      operatorName: users.name,
    })
    .from(supportAccessGrants)
    .innerJoin(users, eq(users.id, supportAccessGrants.platformUserId))
    .where(
      and(
        eq(supportAccessGrants.orgId, ctx.actor.orgId),
        isNull(supportAccessGrants.revokedAt),
        sql`${supportAccessGrants.expiresAt} > ${ctx.now}`,
      ),
    )
    .orderBy(desc(supportAccessGrants.createdAt));
}
