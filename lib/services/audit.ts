import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { auditLogs } from "@/lib/db/schema";

import type { ServiceContext } from "./context";

export interface AuditInput {
  action: string;
  /** Target organisation, when it is not the actor's own (platform actions). */
  orgId?: string;
  entity: string;
  entityId?: string | null;
  propertyId?: string | null;
  reason?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

/** Fields that must never reach the audit trail. */
const REDACTED_KEYS = new Set([
  "password",
  "passwordHash",
  "password_hash",
  "token",
  "tokenHash",
  "token_hash",
  "invitationTokenHash",
  "content",
]);

function sanitise(value: Record<string, unknown> | null | undefined) {
  if (!value) return null;
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (REDACTED_KEYS.has(key)) {
      output[key] = "[redacted]";
      continue;
    }
    output[key] = entry instanceof Date ? entry.toISOString() : entry;
  }
  return output;
}

/**
 * Appends one audit row. Called inside the same transaction as the change it
 * describes, so a rolled-back action leaves no misleading trail (NFR: Audit).
 */
export async function recordAudit(ctx: ServiceContext, input: AuditInput): Promise<void> {
  await ctx.db.insert(auditLogs).values({
    orgId: input.orgId ?? ctx.actor.orgId,
    propertyId: input.propertyId ?? null,
    actorUserId: ctx.actor.userId,
    actorLabel: ctx.actor.label,
    actorRole: ctx.actor.role,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId ?? null,
    reason: input.reason ?? null,
    before: sanitise(input.before),
    after: sanitise(input.after),
    occurredAt: ctx.now,
  });
}

export interface AuditQuery {
  propertyIds?: string[];
  entity?: string;
  entityId?: string;
  action?: string;
  limit?: number;
  offset?: number;
}

export async function listAuditLogs(ctx: ServiceContext, query: AuditQuery = {}) {
  const filters = [eq(auditLogs.orgId, ctx.actor.orgId)];

  if (query.entity) filters.push(eq(auditLogs.entity, query.entity));
  if (query.entityId) filters.push(eq(auditLogs.entityId, query.entityId));
  if (query.action) filters.push(eq(auditLogs.action, query.action));
  if (query.propertyIds?.length) {
    filters.push(
      sql`(${auditLogs.propertyId} IS NULL OR ${inArray(auditLogs.propertyId, query.propertyIds)})`,
    );
  }

  return ctx.db
    .select()
    .from(auditLogs)
    .where(and(...filters))
    .orderBy(desc(auditLogs.occurredAt))
    .limit(Math.min(query.limit ?? 50, 200))
    .offset(query.offset ?? 0);
}
