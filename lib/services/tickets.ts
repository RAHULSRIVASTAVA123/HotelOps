import { and, asc, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { properties, residents, rooms, ticketEvents, tickets, users } from "@/lib/db/schema";
import {
  OPEN_TICKET_STATUSES,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_SLA_HOURS,
  type TicketCategory,
  type TicketPriority,
  type TicketStatus,
} from "@/lib/domain/enums";
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

import { fieldErrorsFrom } from "./accounts";
import { recordAudit } from "./audit";
import {
  assertProperty,
  hasPerm,
  requirePerm,
  withTransaction,
  type ServiceContext,
} from "./context";
import { nextTicketNumber } from "./numbering";

export type Ticket = typeof tickets.$inferSelect;
export type TicketEvent = typeof ticketEvents.$inferSelect;

export const ticketSchema = z.object({
  propertyId: z.string().uuid(),
  residentId: z.string().uuid().optional().or(z.literal("")),
  roomId: z.string().uuid().optional().or(z.literal("")),
  category: z.enum(TICKET_CATEGORIES),
  priority: z.enum(TICKET_PRIORITIES).default("normal"),
  title: z.string().trim().min(4, "Give the issue a short title").max(120),
  description: z.string().trim().min(5, "Describe the issue").max(2000),
});

export type TicketInput = z.input<typeof ticketSchema>;

/**
 * Raises a maintenance ticket or complaint (FR-12).
 *
 * Residents raise their own; staff can raise one on anyone's behalf. The
 * response target is set from the priority, and an emergency is flagged for
 * immediate attention rather than queued behind older work.
 */
export async function createTicket(ctx: ServiceContext, input: TicketInput): Promise<Ticket> {
  const parsed = ticketSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const isResident = Boolean(ctx.actor.residentId);
  if (isResident) {
    requirePerm(ctx, "ticket:create");
    if (data.residentId && data.residentId !== ctx.actor.residentId) {
      throw new AuthorizationError("You can only raise a complaint for yourself.");
    }
  } else {
    requirePerm(ctx, "ticket:create");
    assertProperty(ctx, data.propertyId);
  }

  const residentId = isResident ? ctx.actor.residentId! : data.residentId || null;

  if (residentId) {
    const [resident] = await ctx.db
      .select({ id: residents.id, propertyId: residents.propertyId })
      .from(residents)
      .where(and(eq(residents.id, residentId), eq(residents.orgId, ctx.actor.orgId)))
      .limit(1);
    if (!resident) throw new NotFoundError("That resident no longer exists.");
    if (resident.propertyId !== data.propertyId) {
      throw new ValidationError("The resident is not at that property.", {
        propertyId: "Property does not match the resident.",
      });
    }
  }

  const slaDueAt = new Date(ctx.now.getTime() + TICKET_SLA_HOURS[data.priority] * 3_600_000);

  return withTransaction(ctx, async (tx) => {
    const number = await nextTicketNumber(tx.db, ctx.actor.orgId);

    const [ticket] = await tx.db
      .insert(tickets)
      .values({
        orgId: ctx.actor.orgId,
        propertyId: data.propertyId,
        number,
        residentId,
        roomId: data.roomId || null,
        category: data.category,
        priority: data.priority,
        title: data.title,
        description: data.description,
        status: "open",
        slaDueAt,
        createdBy: ctx.actor.userId,
      })
      .returning();

    await tx.db.insert(ticketEvents).values({
      ticketId: ticket.id,
      type: "created",
      note: data.priority === "emergency" ? "Raised as an emergency" : null,
      toStatus: "open",
      actorUserId: ctx.actor.userId,
      actorLabel: ctx.actor.label,
      occurredAt: ctx.now,
    });

    await recordAudit(tx, {
      action: "ticket.created",
      entity: "ticket",
      entityId: ticket.id,
      propertyId: data.propertyId,
      after: {
        number,
        category: data.category,
        priority: data.priority,
        residentId,
        slaDueAt: slaDueAt.toISOString(),
      },
    });

    return ticket;
  });
}

export const assignSchema = z.object({
  assignedTo: z.string().uuid().optional().or(z.literal("")),
  assignedTeam: z.string().trim().max(60).optional().or(z.literal("")),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  note: z.string().trim().max(400).optional().or(z.literal("")),
});

export async function assignTicket(
  ctx: ServiceContext,
  ticketId: string,
  input: z.input<typeof assignSchema>,
): Promise<Ticket> {
  requirePerm(ctx, "ticket:assign");
  const ticket = await loadTicket(ctx, ticketId);

  const parsed = assignSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  if (!data.assignedTo && !data.assignedTeam) {
    throw new ValidationError("Choose a person or a team to make responsible.", {
      assignedTo: "Choose who is responsible.",
    });
  }
  if (ticket.status === "closed") {
    throw new ConflictError("A closed ticket cannot be reassigned. Reopen it first.");
  }

  const priority = data.priority ?? ticket.priority;
  const slaDueAt =
    data.priority && data.priority !== ticket.priority
      ? new Date(ctx.now.getTime() + TICKET_SLA_HOURS[data.priority] * 3_600_000)
      : ticket.slaDueAt;

  return withTransaction(ctx, async (tx) => {
    const [updated] = await tx.db
      .update(tickets)
      .set({
        assignedTo: data.assignedTo || null,
        assignedTeam: data.assignedTeam || null,
        priority,
        slaDueAt,
        status: ticket.status === "open" || ticket.status === "reopened" ? "assigned" : ticket.status,
      })
      .where(eq(tickets.id, ticketId))
      .returning();

    let assigneeName: string | null = null;
    if (data.assignedTo) {
      const [assignee] = await tx.db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, data.assignedTo))
        .limit(1);
      assigneeName = assignee?.name ?? null;
    }

    await tx.db.insert(ticketEvents).values({
      ticketId,
      type: "assigned",
      note:
        data.note ||
        `Assigned to ${assigneeName ?? data.assignedTeam ?? "team"}${
          data.priority && data.priority !== ticket.priority ? ` · priority ${data.priority}` : ""
        }`,
      fromStatus: ticket.status,
      toStatus: updated.status,
      actorUserId: ctx.actor.userId,
      actorLabel: ctx.actor.label,
      occurredAt: ctx.now,
    });

    await recordAudit(tx, {
      action: "ticket.assigned",
      entity: "ticket",
      entityId: ticketId,
      propertyId: ticket.propertyId,
      before: { assignedTo: ticket.assignedTo, priority: ticket.priority, status: ticket.status },
      after: { assignedTo: data.assignedTo || null, priority, status: updated.status },
    });

    return updated;
  });
}

const ALLOWED_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  open: ["assigned", "in_progress", "resolved", "closed"],
  assigned: ["in_progress", "resolved", "closed"],
  in_progress: ["resolved", "closed"],
  resolved: ["closed", "reopened"],
  closed: ["reopened"],
  reopened: ["assigned", "in_progress", "resolved", "closed"],
};

export const statusSchema = z.object({
  status: z.enum(["in_progress", "resolved", "closed", "reopened"]),
  note: z.string().trim().max(600).optional().or(z.literal("")),
});

/**
 * Moves a ticket along. Resolution needs a note — the record of what was
 * actually done is what makes a reopened complaint arguable (FR-12).
 */
export async function updateTicketStatus(
  ctx: ServiceContext,
  ticketId: string,
  input: z.input<typeof statusSchema>,
): Promise<Ticket> {
  const ticket = await loadTicket(ctx, ticketId);

  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Choose a status.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;

  const isResidentOwner = ctx.actor.residentId && ctx.actor.residentId === ticket.residentId;

  if (data.status === "reopened") {
    // The resident who raised it, or staff, can reopen.
    if (!isResidentOwner) requirePerm(ctx, "ticket:update");
  } else if (isResidentOwner && !hasPerm(ctx, "ticket:update")) {
    throw new AuthorizationError("A resident can reopen a complaint but not resolve it.");
  } else {
    requirePerm(ctx, "ticket:update");
    // Maintenance and housekeeping staff may only touch their own work.
    if (!hasPerm(ctx, "ticket:read") && ticket.assignedTo !== ctx.actor.userId) {
      throw new AuthorizationError("This job is assigned to someone else.");
    }
  }

  if (!ALLOWED_TRANSITIONS[ticket.status].includes(data.status)) {
    throw new ConflictError(
      `A ${ticket.status.replace("_", " ")} ticket cannot move to ${data.status.replace("_", " ")}.`,
    );
  }
  if (data.status === "resolved" && !data.note) {
    throw new ValidationError("Say what was done before marking this resolved.", {
      note: "A resolution note is required.",
    });
  }
  if (data.status === "reopened" && !data.note) {
    throw new ValidationError("Say why this is being reopened.", {
      note: "A reason is required.",
    });
  }
  if (data.status === "closed" && !hasPerm(ctx, "ticket:close")) {
    requirePerm(ctx, "ticket:close");
  }

  return withTransaction(ctx, async (tx) => {
    const [updated] = await tx.db
      .update(tickets)
      .set({
        status: data.status,
        resolutionNote: data.status === "resolved" ? data.note || null : ticket.resolutionNote,
        resolvedAt: data.status === "resolved" ? ctx.now : ticket.resolvedAt,
        closedAt: data.status === "closed" ? ctx.now : data.status === "reopened" ? null : ticket.closedAt,
        reopenCount: data.status === "reopened" ? ticket.reopenCount + 1 : ticket.reopenCount,
        assignedTo: data.status === "reopened" ? ticket.assignedTo : ticket.assignedTo,
      })
      .where(eq(tickets.id, ticketId))
      .returning();

    await tx.db.insert(ticketEvents).values({
      ticketId,
      type: data.status,
      note: data.note || null,
      fromStatus: ticket.status,
      toStatus: data.status,
      actorUserId: ctx.actor.userId,
      actorLabel: isResidentOwner ? `${ctx.actor.label} (resident)` : ctx.actor.label,
      occurredAt: ctx.now,
    });

    await recordAudit(tx, {
      action: `ticket.${data.status}`,
      entity: "ticket",
      entityId: ticketId,
      propertyId: ticket.propertyId,
      reason: data.note || null,
      before: { status: ticket.status, reopenCount: ticket.reopenCount },
      after: { status: data.status, reopenCount: updated.reopenCount },
    });

    return updated;
  });
}

export async function loadTicket(ctx: ServiceContext, ticketId: string): Promise<Ticket> {
  const [ticket] = await ctx.db
    .select()
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), eq(tickets.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!ticket) throw new NotFoundError("That ticket no longer exists.");

  if (ctx.actor.residentId && ctx.actor.residentId === ticket.residentId) return ticket;

  if (hasPerm(ctx, "ticket:read")) {
    assertProperty(ctx, ticket.propertyId);
    return ticket;
  }
  if (hasPerm(ctx, "ticket:read_assigned")) {
    if (ticket.assignedTo !== ctx.actor.userId) {
      throw new AuthorizationError("This job is assigned to someone else.");
    }
    return ticket;
  }
  throw new AuthorizationError("Your role does not have access to maintenance tickets.");
}

export interface TicketListFilters {
  propertyIds?: string[];
  status?: TicketStatus | "open" | "all" | "overdue";
  priority?: TicketPriority;
  category?: TicketCategory;
  residentId?: string;
  assignedTo?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface TicketListRow {
  id: string;
  number: string;
  title: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  propertyId: string;
  propertyName: string;
  residentId: string | null;
  residentName: string | null;
  roomCode: string | null;
  assignedTo: string | null;
  assigneeName: string | null;
  assignedTeam: string | null;
  slaDueAt: Date | null;
  createdAt: Date;
  resolvedAt: Date | null;
  reopenCount: number;
  overdue: boolean;
}

export async function listTickets(
  ctx: ServiceContext,
  filters: TicketListFilters = {},
): Promise<{ rows: TicketListRow[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(filters.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 5), 100);

  const conditions = [eq(tickets.orgId, ctx.actor.orgId)];

  if (ctx.actor.residentId) {
    conditions.push(eq(tickets.residentId, ctx.actor.residentId));
  } else {
    const scope = (filters.propertyIds?.length ? filters.propertyIds : ctx.actor.propertyIds).filter(
      (id) => ctx.actor.propertyIds.includes(id),
    );
    if (scope.length === 0) return { rows: [], total: 0, page, pageSize };
    conditions.push(inArray(tickets.propertyId, scope));

    // Staff with only "assigned work" access never see the whole queue.
    if (!hasPerm(ctx, "ticket:read")) {
      requirePerm(ctx, "ticket:read_assigned");
      conditions.push(eq(tickets.assignedTo, ctx.actor.userId ?? ""));
    }
  }

  if (filters.status === "open") {
    conditions.push(inArray(tickets.status, OPEN_TICKET_STATUSES));
  } else if (filters.status === "overdue") {
    conditions.push(inArray(tickets.status, OPEN_TICKET_STATUSES));
    conditions.push(sql`${tickets.slaDueAt} < ${ctx.now}`);
  } else if (filters.status && filters.status !== "all") {
    conditions.push(eq(tickets.status, filters.status));
  }

  if (filters.priority) conditions.push(eq(tickets.priority, filters.priority));
  if (filters.category) conditions.push(eq(tickets.category, filters.category));
  if (filters.residentId) conditions.push(eq(tickets.residentId, filters.residentId));
  if (filters.assignedTo) conditions.push(eq(tickets.assignedTo, filters.assignedTo));
  if (filters.search) {
    const term = `%${filters.search.toLowerCase()}%`;
    conditions.push(
      or(
        sql`lower(${tickets.title}) like ${term}`,
        sql`lower(${tickets.number}) like ${term}`,
        sql`lower(${tickets.description}) like ${term}`,
      )!,
    );
  }

  const [{ total }] = await ctx.db
    .select({ total: count() })
    .from(tickets)
    .where(and(...conditions));

  const rows = await ctx.db
    .select({
      id: tickets.id,
      number: tickets.number,
      title: tickets.title,
      category: tickets.category,
      priority: tickets.priority,
      status: tickets.status,
      propertyId: tickets.propertyId,
      propertyName: properties.name,
      residentId: tickets.residentId,
      residentName: residents.name,
      roomCode: rooms.code,
      assignedTo: tickets.assignedTo,
      assigneeName: users.name,
      assignedTeam: tickets.assignedTeam,
      slaDueAt: tickets.slaDueAt,
      createdAt: tickets.createdAt,
      resolvedAt: tickets.resolvedAt,
      reopenCount: tickets.reopenCount,
    })
    .from(tickets)
    .innerJoin(properties, eq(properties.id, tickets.propertyId))
    .leftJoin(residents, eq(residents.id, tickets.residentId))
    .leftJoin(rooms, eq(rooms.id, tickets.roomId))
    .leftJoin(users, eq(users.id, tickets.assignedTo))
    .where(and(...conditions))
    .orderBy(
      sql`case ${tickets.priority} when 'emergency' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`,
      asc(tickets.slaDueAt),
      desc(tickets.createdAt),
    )
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    rows: rows.map((row) => ({
      ...row,
      overdue:
        OPEN_TICKET_STATUSES.includes(row.status) &&
        row.slaDueAt !== null &&
        row.slaDueAt.getTime() < ctx.now.getTime(),
    })),
    total: Number(total),
    page,
    pageSize,
  };
}

export interface TicketDetail {
  ticket: Ticket;
  propertyName: string;
  residentName: string | null;
  residentCode: string | null;
  roomCode: string | null;
  assigneeName: string | null;
  events: (TicketEvent & { actorName: string | null })[];
}

export async function getTicketDetail(
  ctx: ServiceContext,
  ticketId: string,
): Promise<TicketDetail> {
  const ticket = await loadTicket(ctx, ticketId);

  const [row] = await ctx.db
    .select({
      propertyName: properties.name,
      residentName: residents.name,
      residentCode: residents.code,
      roomCode: rooms.code,
      assigneeName: users.name,
    })
    .from(tickets)
    .innerJoin(properties, eq(properties.id, tickets.propertyId))
    .leftJoin(residents, eq(residents.id, tickets.residentId))
    .leftJoin(rooms, eq(rooms.id, tickets.roomId))
    .leftJoin(users, eq(users.id, tickets.assignedTo))
    .where(eq(tickets.id, ticketId))
    .limit(1);

  const events = await ctx.db
    .select({
      id: ticketEvents.id,
      ticketId: ticketEvents.ticketId,
      type: ticketEvents.type,
      note: ticketEvents.note,
      fromStatus: ticketEvents.fromStatus,
      toStatus: ticketEvents.toStatus,
      actorUserId: ticketEvents.actorUserId,
      actorLabel: ticketEvents.actorLabel,
      occurredAt: ticketEvents.occurredAt,
      actorName: users.name,
    })
    .from(ticketEvents)
    .leftJoin(users, eq(users.id, ticketEvents.actorUserId))
    .where(eq(ticketEvents.ticketId, ticketId))
    .orderBy(asc(ticketEvents.occurredAt));

  return {
    ticket,
    propertyName: row?.propertyName ?? "",
    residentName: row?.residentName ?? null,
    residentCode: row?.residentCode ?? null,
    roomCode: row?.roomCode ?? null,
    assigneeName: row?.assigneeName ?? null,
    events,
  };
}

export interface TicketCounts {
  open: number;
  overdue: number;
  emergency: number;
  unassigned: number;
  resolvedThisWeek: number;
}

export async function ticketCounts(
  ctx: ServiceContext,
  propertyIds: string[],
): Promise<TicketCounts> {
  if (propertyIds.length === 0) {
    return { open: 0, overdue: 0, emergency: 0, unassigned: 0, resolvedThisWeek: 0 };
  }

  const scopeCondition = and(
    eq(tickets.orgId, ctx.actor.orgId),
    inArray(tickets.propertyId, propertyIds),
    hasPerm(ctx, "ticket:read")
      ? undefined
      : eq(tickets.assignedTo, ctx.actor.userId ?? ""),
  );

  const [open] = await ctx.db
    .select({ total: count() })
    .from(tickets)
    .where(and(scopeCondition, inArray(tickets.status, OPEN_TICKET_STATUSES)));

  const [overdue] = await ctx.db
    .select({ total: count() })
    .from(tickets)
    .where(
      and(
        scopeCondition,
        inArray(tickets.status, OPEN_TICKET_STATUSES),
        sql`${tickets.slaDueAt} < ${ctx.now}`,
      ),
    );

  const [emergency] = await ctx.db
    .select({ total: count() })
    .from(tickets)
    .where(
      and(
        scopeCondition,
        inArray(tickets.status, OPEN_TICKET_STATUSES),
        eq(tickets.priority, "emergency"),
      ),
    );

  const [unassigned] = await ctx.db
    .select({ total: count() })
    .from(tickets)
    .where(
      and(scopeCondition, inArray(tickets.status, OPEN_TICKET_STATUSES), isNull(tickets.assignedTo)),
    );

  const weekAgo = new Date(ctx.now.getTime() - 7 * 86_400_000);
  const [resolved] = await ctx.db
    .select({ total: count() })
    .from(tickets)
    .where(and(scopeCondition, sql`${tickets.resolvedAt} >= ${weekAgo}`));

  return {
    open: Number(open.total),
    overdue: Number(overdue.total),
    emergency: Number(emergency.total),
    unassigned: Number(unassigned.total),
    resolvedThisWeek: Number(resolved.total),
  };
}
