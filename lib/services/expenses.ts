import { and, count, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";

import { expenses, properties, users } from "@/lib/db/schema";
import { EXPENSE_CATEGORIES, type ExpenseCategory } from "@/lib/domain/enums";
import { type IsoDate } from "@/lib/domain/dates";
import { parseAmountToPaise } from "@/lib/domain/money";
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

export type Expense = typeof expenses.$inferSelect;

export const expenseSchema = z.object({
  propertyId: z.string().uuid(),
  category: z.enum(EXPENSE_CATEGORIES),
  vendor: z.string().trim().max(120).optional().or(z.literal("")),
  amount: z
    .string()
    .trim()
    .transform((value) => parseAmountToPaise(value))
    .refine((value): value is number => value !== null && value > 0, "Enter the amount"),
  spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date"),
  reference: z.string().trim().max(80).optional().or(z.literal("")),
  note: z.string().trim().max(300).optional().or(z.literal("")),
});

export type ExpenseInput = z.input<typeof expenseSchema>;

export async function recordExpense(ctx: ServiceContext, input: ExpenseInput): Promise<Expense> {
  requirePerm(ctx, "expense:manage");

  const parsed = expenseSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Please check the highlighted fields.", fieldErrorsFrom(parsed.error));
  }
  const data = parsed.data;
  assertProperty(ctx, data.propertyId);

  if (data.spentOn > contextToday(ctx)) {
    throw new ValidationError("An expense cannot be dated in the future.", {
      spentOn: "Choose today or an earlier date.",
    });
  }

  return withTransaction(ctx, async (tx) => {
    const [expense] = await tx.db
      .insert(expenses)
      .values({
        orgId: ctx.actor.orgId,
        propertyId: data.propertyId,
        category: data.category,
        vendor: data.vendor || null,
        amountPaise: data.amount,
        spentOn: data.spentOn,
        reference: data.reference || null,
        note: data.note || null,
        createdBy: ctx.actor.userId,
      })
      .returning();

    await recordAudit(tx, {
      action: "expense.recorded",
      entity: "expense",
      entityId: expense.id,
      propertyId: data.propertyId,
      after: {
        category: expense.category,
        amountPaise: expense.amountPaise,
        vendor: expense.vendor,
        spentOn: expense.spentOn,
      },
    });

    return expense;
  });
}

export async function deleteExpense(
  ctx: ServiceContext,
  expenseId: string,
  reason: string,
): Promise<void> {
  requirePerm(ctx, "expense:manage");

  const [expense] = await ctx.db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, expenseId), eq(expenses.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!expense) throw new NotFoundError("That expense no longer exists.");
  assertProperty(ctx, expense.propertyId);

  if (!reason.trim()) {
    throw new ValidationError("Give a reason for removing this expense.", {
      reason: "A reason is required.",
    });
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db.delete(expenses).where(eq(expenses.id, expenseId));
    await recordAudit(tx, {
      action: "expense.deleted",
      entity: "expense",
      entityId: expenseId,
      propertyId: expense.propertyId,
      reason,
      before: {
        category: expense.category,
        amountPaise: expense.amountPaise,
        vendor: expense.vendor,
        spentOn: expense.spentOn,
      },
    });
  });
}

export interface ExpenseFilters {
  propertyIds?: string[];
  category?: ExpenseCategory;
  from?: IsoDate;
  to?: IsoDate;
  page?: number;
  pageSize?: number;
}

export interface ExpenseRow {
  id: string;
  propertyId: string;
  propertyName: string;
  category: ExpenseCategory;
  vendor: string | null;
  amountPaise: number;
  spentOn: string;
  reference: string | null;
  note: string | null;
  recordedBy: string | null;
  createdAt: Date;
}

export async function listExpenses(
  ctx: ServiceContext,
  filters: ExpenseFilters = {},
): Promise<{
  rows: ExpenseRow[];
  total: number;
  page: number;
  pageSize: number;
  sumPaise: number;
  byCategory: { category: ExpenseCategory; totalPaise: number }[];
}> {
  requirePerm(ctx, "expense:read");

  const scope = (filters.propertyIds?.length ? filters.propertyIds : ctx.actor.propertyIds).filter(
    (id) => ctx.actor.propertyIds.includes(id),
  );
  const page = Math.max(filters.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 5), 100);

  if (scope.length === 0) {
    return { rows: [], total: 0, page, pageSize, sumPaise: 0, byCategory: [] };
  }

  const conditions = [eq(expenses.orgId, ctx.actor.orgId), inArray(expenses.propertyId, scope)];
  if (filters.category) conditions.push(eq(expenses.category, filters.category));
  if (filters.from) conditions.push(gte(expenses.spentOn, filters.from));
  if (filters.to) conditions.push(lte(expenses.spentOn, filters.to));

  const [{ total }] = await ctx.db
    .select({ total: count() })
    .from(expenses)
    .where(and(...conditions));

  const [{ sum }] = await ctx.db
    .select({ sum: sql<number>`coalesce(sum(${expenses.amountPaise}), 0)::int` })
    .from(expenses)
    .where(and(...conditions));

  const byCategory = await ctx.db
    .select({
      category: expenses.category,
      totalPaise: sql<number>`coalesce(sum(${expenses.amountPaise}), 0)::int`,
    })
    .from(expenses)
    .where(and(...conditions))
    .groupBy(expenses.category)
    .orderBy(desc(sql`sum(${expenses.amountPaise})`));

  const rows = await ctx.db
    .select({
      id: expenses.id,
      propertyId: expenses.propertyId,
      propertyName: properties.name,
      category: expenses.category,
      vendor: expenses.vendor,
      amountPaise: expenses.amountPaise,
      spentOn: expenses.spentOn,
      reference: expenses.reference,
      note: expenses.note,
      recordedBy: users.name,
      createdAt: expenses.createdAt,
    })
    .from(expenses)
    .innerJoin(properties, eq(properties.id, expenses.propertyId))
    .leftJoin(users, eq(users.id, expenses.createdBy))
    .where(and(...conditions))
    .orderBy(desc(expenses.spentOn), desc(expenses.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    rows,
    total: Number(total),
    page,
    pageSize,
    sumPaise: Number(sum),
    byCategory: byCategory.map((row) => ({
      category: row.category,
      totalPaise: Number(row.totalPaise),
    })),
  };
}

export async function expenseTotalBetween(
  ctx: ServiceContext,
  propertyIds: string[],
  from: IsoDate,
  to: IsoDate,
): Promise<number> {
  if (propertyIds.length === 0) return 0;
  const [row] = await ctx.db
    .select({ sum: sql<number>`coalesce(sum(${expenses.amountPaise}), 0)::int` })
    .from(expenses)
    .where(
      and(
        eq(expenses.orgId, ctx.actor.orgId),
        inArray(expenses.propertyId, propertyIds),
        gte(expenses.spentOn, from),
        lte(expenses.spentOn, to),
      ),
    );
  return Number(row?.sum ?? 0);
}
