import { and, count, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";

import {
  expenses,
  invoiceLines,
  invoices,
  ledgerEntries,
  payments,
  properties,
  residents,
  tickets,
} from "@/lib/db/schema";
import { monthBounds } from "@/lib/domain/billing";
import { addDays, type IsoDate } from "@/lib/domain/dates";
import { OPEN_TICKET_STATUSES, type PaymentMethod } from "@/lib/domain/enums";

import { capacityByProperty, occupancyRate, type PropertyCapacity } from "./properties";
import { arrivalsAndDepartures } from "./residents";
import { collectionsBetween } from "./payments";
import { expenseTotalBetween } from "./expenses";
import { ticketCounts, type TicketCounts } from "./tickets";
import { contextToday, hasPerm, requirePerm, type ServiceContext } from "./context";

/**
 * Metric definitions used across the product, written once so the dashboard,
 * the lists and the exports cannot drift apart (FR-16):
 *
 *   physical beds   every bed record at the property
 *   unavailable     beds under cleaning, repair or a block
 *   sellable        physical − unavailable
 *   committed       occupied + reserved
 *   occupancy       committed ÷ sellable
 *   dues            operating ledger debits − credits, per resident
 *   deposit held    deposit ledger credits − debits (a liability, not income)
 */

export interface CommandCentre {
  asOf: Date;
  capacity: PropertyCapacity;
  occupancyPercent: number;
  sellableBeds: number;
  arrivalsToday: number;
  departuresDue: number;
  residentsActive: number;
  pendingVerification: number;
  duesOutstandingPaise: number;
  duesOverduePaise: number;
  overdueResidents: number;
  depositHeldPaise: number;
  collectedThisMonthPaise: number;
  expensesThisMonthPaise: number;
  unreconciledPayments: number;
  tickets: TicketCounts;
}

export async function commandCentre(
  ctx: ServiceContext,
  propertyIds: string[],
): Promise<CommandCentre> {
  const scope = propertyIds.filter((id) => ctx.actor.propertyIds.includes(id));
  const today = contextToday(ctx);
  const month = monthBounds(today);

  const emptyCapacity: PropertyCapacity = {
    propertyId: scope[0] ?? "",
    beds: 0,
    rooms: 0,
    occupied: 0,
    reserved: 0,
    vacant: 0,
    unavailable: 0,
  };

  if (scope.length === 0) {
    return {
      asOf: ctx.now,
      capacity: emptyCapacity,
      occupancyPercent: 0,
      sellableBeds: 0,
      arrivalsToday: 0,
      departuresDue: 0,
      residentsActive: 0,
      pendingVerification: 0,
      duesOutstandingPaise: 0,
      duesOverduePaise: 0,
      overdueResidents: 0,
      depositHeldPaise: 0,
      collectedThisMonthPaise: 0,
      expensesThisMonthPaise: 0,
      unreconciledPayments: 0,
      tickets: { open: 0, overdue: 0, emergency: 0, unassigned: 0, resolvedThisWeek: 0 },
    };
  }

  const capacityMap = await capacityByProperty(ctx.db, scope);
  const capacity = [...capacityMap.values()].reduce(
    (total, entry) => ({
      propertyId: scope.length === 1 ? entry.propertyId : "",
      beds: total.beds + entry.beds,
      rooms: total.rooms + entry.rooms,
      occupied: total.occupied + entry.occupied,
      reserved: total.reserved + entry.reserved,
      vacant: total.vacant + entry.vacant,
      unavailable: total.unavailable + entry.unavailable,
    }),
    emptyCapacity,
  );

  const canSeeResidents = hasPerm(ctx, "resident:read");
  const canSeeFinance = hasPerm(ctx, "invoice:read") || hasPerm(ctx, "ledger:read");

  const [activeRow] = canSeeResidents
    ? await ctx.db
        .select({ total: count() })
        .from(residents)
        .where(and(inArray(residents.propertyId, scope), eq(residents.status, "active")))
    : [{ total: 0 }];

  const [pendingRow] = canSeeResidents
    ? await ctx.db
        .select({ total: count() })
        .from(residents)
        .where(
          and(
            inArray(residents.propertyId, scope),
            eq(residents.verificationStatus, "pending"),
            ne(residents.status, "checked_out"),
          ),
        )
    : [{ total: 0 }];

  const { arrivals, departures } = canSeeResidents
    ? await arrivalsAndDepartures(ctx, scope)
    : { arrivals: [], departures: [] };

  let duesOutstanding = 0;
  let duesOverdue = 0;
  let overdueResidents = 0;
  let depositHeld = 0;
  let collected = 0;
  let expensesTotal = 0;
  let unreconciled = 0;

  if (canSeeFinance) {
    const [outstandingRow] = await ctx.db
      .select({
        total: sql<number>`coalesce(sum(${invoices.totalPaise} - ${invoices.paidPaise}), 0)::int`,
      })
      .from(invoices)
      .where(
        and(
          inArray(invoices.propertyId, scope),
          inArray(invoices.status, ["issued", "part_paid"]),
        ),
      );
    duesOutstanding = Number(outstandingRow?.total ?? 0);

    const [overdueRow] = await ctx.db
      .select({
        total: sql<number>`coalesce(sum(${invoices.totalPaise} - ${invoices.paidPaise}), 0)::int`,
        residents: sql<number>`count(distinct ${invoices.residentId})::int`,
      })
      .from(invoices)
      .where(
        and(
          inArray(invoices.propertyId, scope),
          inArray(invoices.status, ["issued", "part_paid"]),
          sql`${invoices.dueDate} < ${today}`,
        ),
      );
    duesOverdue = Number(overdueRow?.total ?? 0);
    overdueResidents = Number(overdueRow?.residents ?? 0);

    const [depositRow] = await ctx.db
      .select({
        total: sql<number>`coalesce(sum(${ledgerEntries.creditPaise} - ${ledgerEntries.debitPaise}), 0)::int`,
      })
      .from(ledgerEntries)
      .where(
        and(inArray(ledgerEntries.propertyId, scope), eq(ledgerEntries.isDeposit, true)),
      );
    depositHeld = Number(depositRow?.total ?? 0);

    const collections = await collectionsBetween(ctx, scope, month.start, month.end);
    collected = collections.receivedPaise;

    if (hasPerm(ctx, "expense:read")) {
      expensesTotal = await expenseTotalBetween(ctx, scope, month.start, month.end);
    }

    const [unreconciledRow] = await ctx.db
      .select({ total: count() })
      .from(payments)
      .where(
        and(
          inArray(payments.propertyId, scope),
          eq(payments.status, "succeeded"),
          sql`${payments.reconciledAt} is null`,
        ),
      );
    unreconciled = Number(unreconciledRow?.total ?? 0);
  }

  return {
    asOf: ctx.now,
    capacity,
    occupancyPercent: occupancyRate(capacity),
    sellableBeds: capacity.vacant,
    arrivalsToday: arrivals.length,
    departuresDue: departures.length,
    residentsActive: Number(activeRow?.total ?? 0),
    pendingVerification: Number(pendingRow?.total ?? 0),
    duesOutstandingPaise: duesOutstanding,
    duesOverduePaise: duesOverdue,
    overdueResidents,
    depositHeldPaise: depositHeld,
    collectedThisMonthPaise: collected,
    expensesThisMonthPaise: expensesTotal,
    unreconciledPayments: unreconciled,
    tickets: await ticketCounts(ctx, scope),
  };
}

export interface FinanceSummary {
  from: IsoDate;
  to: IsoDate;
  /** Invoiced in the period, excluding the refundable deposit. */
  billedPaise: number;
  depositBilledPaise: number;
  discountPaise: number;
  lateFeePaise: number;
  /** Cash actually received in the period, deposits included. */
  receivedPaise: number;
  depositReceivedPaise: number;
  providerFeePaise: number;
  expensePaise: number;
  /** Received − deposits received − expenses: a cash view, not profit. */
  cashSurplusPaise: number;
  /** Billed (excluding deposit) − expenses: an accrual view. */
  accrualSurplusPaise: number;
  outstandingPaise: number;
  overduePaise: number;
  byMethod: { method: PaymentMethod; totalPaise: number }[];
}

/**
 * Finance report for a date range (FR-11).
 *
 * The deposit is reported separately and never counted as income, and the cash
 * and accrual views are both shown rather than one number that means neither.
 */
export async function financeSummary(
  ctx: ServiceContext,
  propertyIds: string[],
  from: IsoDate,
  to: IsoDate,
): Promise<FinanceSummary> {
  requirePerm(ctx, "invoice:read");
  const scope = propertyIds.filter((id) => ctx.actor.propertyIds.includes(id));

  const empty: FinanceSummary = {
    from,
    to,
    billedPaise: 0,
    depositBilledPaise: 0,
    discountPaise: 0,
    lateFeePaise: 0,
    receivedPaise: 0,
    depositReceivedPaise: 0,
    providerFeePaise: 0,
    expensePaise: 0,
    cashSurplusPaise: 0,
    accrualSurplusPaise: 0,
    outstandingPaise: 0,
    overduePaise: 0,
    byMethod: [],
  };
  if (scope.length === 0) return empty;

  const lineTotals = await ctx.db
    .select({
      kind: invoiceLines.kind,
      total: sql<number>`coalesce(sum(${invoiceLines.amountPaise}), 0)::int`,
    })
    .from(invoiceLines)
    .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
    .where(
      and(
        inArray(invoices.propertyId, scope),
        ne(invoices.status, "void"),
        gte(invoices.issueDate, from),
        lte(invoices.issueDate, to),
      ),
    )
    .groupBy(invoiceLines.kind);

  let billed = 0;
  let depositBilled = 0;
  let discount = 0;
  let lateFee = 0;

  for (const row of lineTotals) {
    const total = Number(row.total);
    if (row.kind === "deposit") depositBilled += total;
    else if (row.kind === "discount") discount += Math.abs(total);
    else if (row.kind === "late_fee") {
      lateFee += total;
      billed += total;
    } else billed += total;
  }
  billed -= discount;

  const collections = await collectionsBetween(ctx, scope, from, to);
  const expenseTotal = hasPerm(ctx, "expense:read")
    ? await expenseTotalBetween(ctx, scope, from, to)
    : 0;

  const today = contextToday(ctx);
  const [outstandingRow] = await ctx.db
    .select({
      outstanding: sql<number>`coalesce(sum(${invoices.totalPaise} - ${invoices.paidPaise}), 0)::int`,
      overdue: sql<number>`coalesce(sum(case when ${invoices.dueDate} < ${today} then ${invoices.totalPaise} - ${invoices.paidPaise} else 0 end), 0)::int`,
    })
    .from(invoices)
    .where(
      and(inArray(invoices.propertyId, scope), inArray(invoices.status, ["issued", "part_paid"])),
    );

  const rentReceived = collections.receivedPaise - collections.depositPaise;

  return {
    from,
    to,
    billedPaise: billed,
    depositBilledPaise: depositBilled,
    discountPaise: discount,
    lateFeePaise: lateFee,
    receivedPaise: collections.receivedPaise,
    depositReceivedPaise: collections.depositPaise,
    providerFeePaise: collections.feePaise,
    expensePaise: expenseTotal,
    cashSurplusPaise: rentReceived - expenseTotal,
    accrualSurplusPaise: billed - expenseTotal,
    outstandingPaise: Number(outstandingRow?.outstanding ?? 0),
    overduePaise: Number(outstandingRow?.overdue ?? 0),
    byMethod: collections.byMethod,
  };
}

export interface AgingBucket {
  label: string;
  fromDays: number;
  toDays: number | null;
  amountPaise: number;
  invoices: number;
}

/** Overdue invoices grouped by how long they have been overdue (FR-11). */
export async function duesAging(
  ctx: ServiceContext,
  propertyIds: string[],
): Promise<{ buckets: AgingBucket[]; totalPaise: number }> {
  requirePerm(ctx, "invoice:read");
  const scope = propertyIds.filter((id) => ctx.actor.propertyIds.includes(id));
  if (scope.length === 0) return { buckets: [], totalPaise: 0 };

  const today = contextToday(ctx);
  const definitions: { label: string; fromDays: number; toDays: number | null }[] = [
    { label: "Not yet due", fromDays: -9999, toDays: 0 },
    { label: "1–30 days", fromDays: 1, toDays: 30 },
    { label: "31–60 days", fromDays: 31, toDays: 60 },
    { label: "61–90 days", fromDays: 61, toDays: 90 },
    { label: "Over 90 days", fromDays: 91, toDays: null },
  ];

  const rows = await ctx.db
    .select({
      dueDate: invoices.dueDate,
      outstanding: sql<number>`(${invoices.totalPaise} - ${invoices.paidPaise})::int`,
    })
    .from(invoices)
    .where(
      and(inArray(invoices.propertyId, scope), inArray(invoices.status, ["issued", "part_paid"])),
    );

  const buckets: AgingBucket[] = definitions.map((definition) => ({
    ...definition,
    amountPaise: 0,
    invoices: 0,
  }));

  let total = 0;
  for (const row of rows) {
    const outstanding = Number(row.outstanding);
    if (outstanding <= 0) continue;
    total += outstanding;

    const daysOverdue = Math.round(
      (new Date(`${today}T00:00:00Z`).getTime() - new Date(`${row.dueDate}T00:00:00Z`).getTime()) /
        86_400_000,
    );

    const bucket =
      buckets.find(
        (entry) =>
          daysOverdue >= entry.fromDays && (entry.toDays === null || daysOverdue <= entry.toDays),
      ) ?? buckets[0];

    bucket.amountPaise += outstanding;
    bucket.invoices += 1;
  }

  return { buckets, totalPaise: total };
}

export interface PortfolioRow {
  propertyId: string;
  propertyName: string;
  city: string | null;
  capacity: PropertyCapacity;
  occupancyPercent: number;
  residentsActive: number;
  outstandingPaise: number;
  collectedThisMonthPaise: number;
  expensesThisMonthPaise: number;
  openTickets: number;
}

/** One row per property, with the same definitions as the single-property view. */
export async function portfolioReport(ctx: ServiceContext): Promise<PortfolioRow[]> {
  requirePerm(ctx, "property:read");
  const scope = ctx.actor.propertyIds;
  if (scope.length === 0) return [];

  const today = contextToday(ctx);
  const month = monthBounds(today);

  const propertyRows = await ctx.db
    .select({ id: properties.id, name: properties.name, city: properties.city })
    .from(properties)
    .where(and(eq(properties.orgId, ctx.actor.orgId), inArray(properties.id, scope)));

  const capacityMap = await capacityByProperty(ctx.db, scope);

  const activeRows = await ctx.db
    .select({ propertyId: residents.propertyId, total: count() })
    .from(residents)
    .where(and(inArray(residents.propertyId, scope), eq(residents.status, "active")))
    .groupBy(residents.propertyId);

  const outstandingRows = await ctx.db
    .select({
      propertyId: invoices.propertyId,
      total: sql<number>`coalesce(sum(${invoices.totalPaise} - ${invoices.paidPaise}), 0)::int`,
    })
    .from(invoices)
    .where(
      and(inArray(invoices.propertyId, scope), inArray(invoices.status, ["issued", "part_paid"])),
    )
    .groupBy(invoices.propertyId);

  const collectedRows = await ctx.db
    .select({
      propertyId: payments.propertyId,
      total: sql<number>`coalesce(sum(${payments.amountPaise}), 0)::int`,
    })
    .from(payments)
    .where(
      and(
        inArray(payments.propertyId, scope),
        eq(payments.status, "succeeded"),
        gte(payments.receivedAt, new Date(`${month.start}T00:00:00Z`)),
        lte(payments.receivedAt, new Date(`${month.end}T23:59:59Z`)),
      ),
    )
    .groupBy(payments.propertyId);

  const expenseRows = hasPerm(ctx, "expense:read")
    ? await ctx.db
        .select({
          propertyId: expenses.propertyId,
          total: sql<number>`coalesce(sum(${expenses.amountPaise}), 0)::int`,
        })
        .from(expenses)
        .where(
          and(
            inArray(expenses.propertyId, scope),
            gte(expenses.spentOn, month.start),
            lte(expenses.spentOn, month.end),
          ),
        )
        .groupBy(expenses.propertyId)
    : [];

  const ticketRows = await ctx.db
    .select({ propertyId: tickets.propertyId, total: count() })
    .from(tickets)
    .where(
      and(inArray(tickets.propertyId, scope), inArray(tickets.status, OPEN_TICKET_STATUSES)),
    )
    .groupBy(tickets.propertyId);

  return propertyRows.map((property) => {
    const capacity =
      capacityMap.get(property.id) ??
      ({
        propertyId: property.id,
        beds: 0,
        rooms: 0,
        occupied: 0,
        reserved: 0,
        vacant: 0,
        unavailable: 0,
      } satisfies PropertyCapacity);

    return {
      propertyId: property.id,
      propertyName: property.name,
      city: property.city,
      capacity,
      occupancyPercent: occupancyRate(capacity),
      residentsActive: Number(
        activeRows.find((row) => row.propertyId === property.id)?.total ?? 0,
      ),
      outstandingPaise: Number(
        outstandingRows.find((row) => row.propertyId === property.id)?.total ?? 0,
      ),
      collectedThisMonthPaise: Number(
        collectedRows.find((row) => row.propertyId === property.id)?.total ?? 0,
      ),
      expensesThisMonthPaise: Number(
        expenseRows.find((row) => row.propertyId === property.id)?.total ?? 0,
      ),
      openTickets: Number(ticketRows.find((row) => row.propertyId === property.id)?.total ?? 0),
    };
  });
}

/** Collections per day for the last n days, for the trend strip. */
export async function collectionTrend(
  ctx: ServiceContext,
  propertyIds: string[],
  days = 30,
): Promise<{ date: IsoDate; amountPaise: number }[]> {
  const scope = propertyIds.filter((id) => ctx.actor.propertyIds.includes(id));
  if (scope.length === 0) return [];

  const today = contextToday(ctx);
  const start = addDays(today, -(days - 1));

  const rows = await ctx.db
    .select({
      day: sql<string>`to_char(${payments.receivedAt}, 'YYYY-MM-DD')`,
      total: sql<number>`coalesce(sum(${payments.amountPaise}), 0)::int`,
    })
    .from(payments)
    .where(
      and(
        inArray(payments.propertyId, scope),
        eq(payments.status, "succeeded"),
        gte(payments.receivedAt, new Date(`${start}T00:00:00Z`)),
      ),
    )
    .groupBy(sql`to_char(${payments.receivedAt}, 'YYYY-MM-DD')`);

  const series: { date: IsoDate; amountPaise: number }[] = [];
  for (let index = 0; index < days; index += 1) {
    const date = addDays(start, index);
    series.push({
      date,
      amountPaise: Number(rows.find((row) => row.day === date)?.total ?? 0),
    });
  }
  return series;
}
