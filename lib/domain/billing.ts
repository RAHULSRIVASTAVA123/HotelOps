/**
 * Billing arithmetic. Every function here is pure: given the same inputs it
 * returns the same amounts, which is what lets the invoice run, the resident
 * ledger, the settlement screen and the test suite agree on a number.
 */

import {
  addDays,
  addMonths,
  assertIsoDate,
  endOfMonth,
  inclusiveDays,
  isAfter,
  maxDate,
  minDate,
  type IsoDate,
} from "./dates";
import { BILLING_CYCLE_MONTHS, type BillingCycle } from "./enums";
import { applyBasisPoints, roundPaise } from "./money";

export interface CyclePeriod {
  /** Stable key for the period; a second run with the same key is a no-op. */
  cycleKey: string;
  periodStart: IsoDate;
  periodEnd: IsoDate;
  issueDate: IsoDate;
  dueDate: IsoDate;
  label: string;
}

const MONTH_LABELS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function monthLabel(date: IsoDate): string {
  const [year, month] = date.split("-").map(Number);
  return `${MONTH_LABELS[month - 1]} ${year}`;
}

/**
 * Finds the billing period that contains `reference`.
 *
 * `anchorDay` is the day of the month a period starts on. With an anchor of 1 a
 * monthly period is a calendar month; with an anchor of 5 it runs 5th to 4th.
 * The anchor is capped at 28 so that every month has the day.
 */
export function resolveCycle(params: {
  cycle: BillingCycle;
  anchorDay: number;
  reference: IsoDate;
  graceDays?: number;
}): CyclePeriod {
  const reference = assertIsoDate(params.reference, "reference");
  const anchorDay = Math.min(Math.max(Math.trunc(params.anchorDay) || 1, 1), 28);
  const months = BILLING_CYCLE_MONTHS[params.cycle];
  const graceDays = Math.max(params.graceDays ?? 0, 0);

  const [year, month, day] = reference.split("-").map(Number);
  let periodStart: IsoDate = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(
    anchorDay,
  ).padStart(2, "0")}`;
  if (day < anchorDay) periodStart = addMonths(periodStart, -1);

  // Multi-month cycles are aligned to a fixed grid from the start of the year
  // so that the same resident always lands in the same quarter or semester.
  if (months > 1) {
    const startMonthIndex = Number(periodStart.slice(5, 7)) - 1;
    const alignedMonthIndex = Math.floor(startMonthIndex / months) * months;
    periodStart = addMonths(periodStart, alignedMonthIndex - startMonthIndex);
  }

  const periodEnd = addDays(addMonths(periodStart, months), -1);
  const issueDate = periodStart;
  const dueDate = addDays(periodStart, graceDays);
  const cycleKey =
    months === 1 ? periodStart.slice(0, 7) : `${periodStart.slice(0, 7)}+${months}m`;

  const label =
    months === 1
      ? monthLabel(periodStart)
      : `${monthLabel(periodStart)} – ${monthLabel(periodEnd)}`;

  return { cycleKey, periodStart, periodEnd, issueDate, dueDate, label };
}

/** The period immediately after the given one. */
export function nextCycle(
  period: CyclePeriod,
  cycle: BillingCycle,
  anchorDay: number,
  graceDays = 0,
): CyclePeriod {
  return resolveCycle({
    cycle,
    anchorDay,
    reference: addDays(period.periodEnd, 1),
    graceDays,
  });
}

export interface ProrationInput {
  rentPaise: number;
  periodStart: IsoDate;
  periodEnd: IsoDate;
  /** First day the resident is liable; earlier than the period means full. */
  occupancyStart?: IsoDate | null;
  /** Last day the resident is liable, inclusive. */
  occupancyEnd?: IsoDate | null;
}

export interface ProrationResult {
  amountPaise: number;
  chargedDays: number;
  periodDays: number;
  isFullPeriod: boolean;
  from: IsoDate | null;
  to: IsoDate | null;
}

/**
 * Charges only the days a resident actually holds the bed. A mid-month move-in,
 * a mid-month transfer and a mid-month exit all go through this one function, so
 * the two halves of a transfer always add up to one full period.
 */
export function prorateRent(input: ProrationInput): ProrationResult {
  const periodStart = assertIsoDate(input.periodStart, "periodStart");
  const periodEnd = assertIsoDate(input.periodEnd, "periodEnd");
  if (isAfter(periodStart, periodEnd)) {
    throw new RangeError("periodStart must not be after periodEnd");
  }

  const periodDays = inclusiveDays(periodStart, periodEnd);
  const from = input.occupancyStart ? maxDate(periodStart, input.occupancyStart) : periodStart;
  const to = input.occupancyEnd ? minDate(periodEnd, input.occupancyEnd) : periodEnd;

  if (isAfter(from, to)) {
    return { amountPaise: 0, chargedDays: 0, periodDays, isFullPeriod: false, from: null, to: null };
  }

  const chargedDays = inclusiveDays(from, to);
  if (chargedDays >= periodDays) {
    return {
      amountPaise: input.rentPaise,
      chargedDays: periodDays,
      periodDays,
      isFullPeriod: true,
      from,
      to,
    };
  }

  return {
    amountPaise: roundPaise((input.rentPaise * chargedDays) / periodDays),
    chargedDays,
    periodDays,
    isFullPeriod: false,
    from,
    to,
  };
}

export interface LateFeeInput {
  outstandingPaise: number;
  dueDate: IsoDate;
  asOf: IsoDate;
  flatPaise: number;
  percentBps: number;
}

/**
 * A single late fee per invoice once the due date has passed — deliberately not
 * compounding daily, so a resident can always predict the amount.
 */
export function computeLateFee(input: LateFeeInput): number {
  if (input.outstandingPaise <= 0) return 0;
  if (!isAfter(input.asOf, input.dueDate)) return 0;
  const percentPart = applyBasisPoints(input.outstandingPaise, Math.max(input.percentBps, 0));
  return Math.max(input.flatPaise, 0) + percentPart;
}

export interface PayableInvoice {
  id: string;
  dueDate: IsoDate;
  outstandingPaise: number;
}

export interface PaymentAllocationPlan {
  allocations: { invoiceId: string; amountPaise: number }[];
  appliedPaise: number;
  /** Money left over after every open invoice is settled: an advance. */
  unappliedPaise: number;
}

/**
 * Applies a receipt to open invoices, oldest due date first. A short payment
 * settles the oldest invoice partly rather than being spread thin, and anything
 * beyond the last open invoice is reported as an advance instead of being
 * silently dropped.
 */
export function planPaymentAllocation(
  amountPaise: number,
  invoices: PayableInvoice[],
): PaymentAllocationPlan {
  if (amountPaise <= 0) {
    return { allocations: [], appliedPaise: 0, unappliedPaise: Math.max(amountPaise, 0) };
  }

  const ordered = [...invoices]
    .filter((invoice) => invoice.outstandingPaise > 0)
    .sort((a, b) => (a.dueDate === b.dueDate ? a.id.localeCompare(b.id) : a.dueDate < b.dueDate ? -1 : 1));

  let remaining = amountPaise;
  const allocations: { invoiceId: string; amountPaise: number }[] = [];

  for (const invoice of ordered) {
    if (remaining <= 0) break;
    const applied = Math.min(remaining, invoice.outstandingPaise);
    allocations.push({ invoiceId: invoice.id, amountPaise: applied });
    remaining -= applied;
  }

  return {
    allocations,
    appliedPaise: amountPaise - remaining,
    unappliedPaise: remaining,
  };
}

export interface SettlementInput {
  depositHeldPaise: number;
  outstandingDuesPaise: number;
  deductionsPaise: number;
}

export interface SettlementResult {
  depositHeldPaise: number;
  outstandingDuesPaise: number;
  deductionsPaise: number;
  advanceCreditPaise: number;
  depositRefundPaise: number;
  /** Amount to return to the resident. */
  refundablePaise: number;
  /** Amount the resident still owes after the deposit is used up. */
  payablePaise: number;
  /** Portion of the deposit consumed by dues and deductions. */
  depositAppliedPaise: number;
}

/**
 * Deposit settlement (FR-10). The deposit is a liability, not income: it is
 * applied to dues and authorised deductions, and only the balance is refundable.
 */
export function computeSettlement(input: SettlementInput): SettlementResult {
  const deposit = Math.max(input.depositHeldPaise, 0);
  const dues = Math.max(input.outstandingDuesPaise, 0);
  const advanceCredit = Math.max(-input.outstandingDuesPaise, 0);
  const deductions = Math.max(input.deductionsPaise, 0);

  const claims = dues + deductions;
  const depositApplied = Math.min(deposit, claims);
  const depositRefund = Math.max(deposit - claims, 0);

  return {
    depositHeldPaise: deposit,
    outstandingDuesPaise: dues,
    deductionsPaise: deductions,
    advanceCreditPaise: advanceCredit,
    depositRefundPaise: depositRefund,
    refundablePaise: depositRefund + advanceCredit,
    payablePaise: Math.max(claims - deposit, 0),
    depositAppliedPaise: depositApplied,
  };
}

/**
 * Exit date for a notice (FR-10): the requested date is honoured when it
 * already satisfies the notice period, otherwise the policy date applies and
 * the original request is kept on the record.
 */
export function computeExitDate(params: {
  noticeDate: IsoDate;
  requestedExitDate: IsoDate;
  noticePeriodDays: number;
}): { computedExitDate: IsoDate; shortfallDays: number; policyExitDate: IsoDate } {
  const policyExitDate = addDays(params.noticeDate, Math.max(params.noticePeriodDays, 0));
  const requested = assertIsoDate(params.requestedExitDate, "requestedExitDate");
  const shortfallDays = Math.max(inclusiveDays(requested, policyExitDate) - 1, 0);
  return {
    policyExitDate,
    computedExitDate: maxDate(requested, policyExitDate),
    shortfallDays,
  };
}

/** Last day of the month that contains the date — used for monthly reports. */
export function monthBounds(date: IsoDate): { start: IsoDate; end: IsoDate } {
  return { start: `${date.slice(0, 7)}-01`, end: endOfMonth(date) };
}
