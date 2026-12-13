/**
 * Calendar helpers.
 *
 * Billing, notice periods and proration are all whole-day concepts, so they are
 * handled as ISO date strings ("2026-12-13") and never as timestamps. That
 * removes the class of bug where a month boundary moves because the server runs
 * in a different timezone from the property.
 */

export type IsoDate = string;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

export function assertIsoDate(value: unknown, field = "date"): IsoDate {
  if (!isIsoDate(value)) throw new TypeError(`${field} must be an ISO date (YYYY-MM-DD)`);
  return value;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toUtc(date: IsoDate): Date {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function fromUtc(value: Date): IsoDate {
  return value.toISOString().slice(0, 10);
}

/** The property's current date, taken in the property's own timezone. */
export function todayIn(timezone = "Asia/Kolkata", now: Date = new Date()): IsoDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parts.replace(/\//g, "-");
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const value = toUtc(assertIsoDate(date));
  value.setUTCDate(value.getUTCDate() + days);
  return fromUtc(value);
}

/**
 * Adds whole months, clamping to the end of the target month so that
 * 31 January + 1 month is 28 (or 29) February rather than 2 March.
 */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const [year, month, day] = assertIsoDate(date).split("-").map(Number);
  const totalMonths = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth));
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(
    clampedDay,
  ).padStart(2, "0")}`;
}

/** Calendar days from `from` to `to`; negative when `to` is earlier. */
export function diffDays(from: IsoDate, to: IsoDate): number {
  const ms = toUtc(assertIsoDate(to)).getTime() - toUtc(assertIsoDate(from)).getTime();
  return Math.round(ms / 86_400_000);
}

/** Inclusive day count, the unit used for proration. */
export function inclusiveDays(from: IsoDate, to: IsoDate): number {
  return diffDays(from, to) + 1;
}

export function startOfMonth(date: IsoDate): IsoDate {
  return `${assertIsoDate(date).slice(0, 7)}-01`;
}

export function endOfMonth(date: IsoDate): IsoDate {
  const [year, month] = assertIsoDate(date).split("-").map(Number);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${daysInMonth(
    year,
    month,
  )}`;
}

export function minDate(a: IsoDate, b: IsoDate): IsoDate {
  return a <= b ? a : b;
}

export function maxDate(a: IsoDate, b: IsoDate): IsoDate {
  return a >= b ? a : b;
}

export function isBefore(a: IsoDate, b: IsoDate): boolean {
  return assertIsoDate(a) < assertIsoDate(b);
}

export function isAfter(a: IsoDate, b: IsoDate): boolean {
  return assertIsoDate(a) > assertIsoDate(b);
}

/** True when `date` falls inside the inclusive range. */
export function isWithin(date: IsoDate, start: IsoDate, end: IsoDate): boolean {
  return assertIsoDate(date) >= assertIsoDate(start) && date <= assertIsoDate(end);
}

/* ------------------------------------------------------------------ *
 * Display
 * ------------------------------------------------------------------ */

const DAY_MONTH_YEAR = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatIsoDate(date: IsoDate | null | undefined): string {
  if (!date || !isIsoDate(date)) return "—";
  return DAY_MONTH_YEAR.format(toUtc(date));
}

export function formatDateTime(
  value: Date | string | null | undefined,
  timezone = "Asia/Kolkata",
): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: timezone,
  }).format(date);
}

/** The date part of a timestamp, in the given timezone. */
export function formatTimestampDate(
  value: Date | string | null | undefined,
  timezone = "Asia/Kolkata",
): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: timezone,
  }).format(date);
}

export function formatTime(
  value: Date | string | null | undefined,
  timezone = "Asia/Kolkata",
): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: timezone,
  }).format(date);
}

/** "3 days ago", "in 2 days", "today" — used in listings and timelines. */
export function relativeDays(from: IsoDate, to: IsoDate): string {
  const days = diffDays(from, to);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${Math.abs(days)} days ago`;
}
