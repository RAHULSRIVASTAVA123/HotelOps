/**
 * Money is stored and calculated as whole paise. Nothing in the product uses
 * floating point rupees, so a sum of amounts is always exact and the rounding
 * policy lives in one place.
 */

export const PAISE_PER_RUPEE = 100;

/** Rounds half away from zero, which is what Indian invoices expect. */
export function roundPaise(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError("Amount must be a finite number");
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

export function rupeesToPaise(rupees: number): number {
  return roundPaise(rupees * PAISE_PER_RUPEE);
}

export function paiseToRupees(paise: number): number {
  return paise / PAISE_PER_RUPEE;
}

/**
 * Parses an amount typed by a person: "12,500", "12500.50", "₹ 12,500" all
 * become paise. Returns null when the text is not a usable amount, so callers
 * can show a field-level error instead of saving a wrong number.
 */
export function parseAmountToPaise(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") {
    return Number.isFinite(input) ? rupeesToPaise(input) : null;
  }

  const cleaned = input.replace(/[₹,\s]/g, "").trim();
  if (cleaned === "") return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;

  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return rupeesToPaise(value);
}

const INR = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const INR_WITH_PAISE = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formats paise for display. Whole-rupee amounts hide the decimals, which keeps
 * dense tables readable; amounts with paise always show them.
 */
export function formatPaise(paise: number, options?: { alwaysShowPaise?: boolean }): string {
  const rupees = paiseToRupees(paise);
  const hasPaise = paise % PAISE_PER_RUPEE !== 0;
  return options?.alwaysShowPaise || hasPaise ? INR_WITH_PAISE.format(rupees) : INR.format(rupees);
}

/** Plain number for CSV columns: rupees with two decimals, no symbol. */
export function formatPaiseForExport(paise: number): string {
  return (paise / PAISE_PER_RUPEE).toFixed(2);
}

/**
 * ASCII-safe amount for PDFs: the standard PDF fonts cannot encode the rupee
 * sign, so documents print "INR 9,000.00" rather than failing to render.
 */
export function formatPaiseAscii(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const absolute = Math.abs(paise);
  const rupees = Math.floor(absolute / PAISE_PER_RUPEE);
  const remainder = String(absolute % PAISE_PER_RUPEE).padStart(2, "0");
  const grouped = new Intl.NumberFormat("en-IN").format(rupees);
  return `${sign}INR ${grouped}.${remainder}`;
}

export function sumPaise(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/**
 * Splits a percentage off an amount using basis points so that the result stays
 * in whole paise (250 bps = 2.5%).
 */
export function applyBasisPoints(paise: number, basisPoints: number): number {
  return roundPaise((paise * basisPoints) / 10_000);
}
