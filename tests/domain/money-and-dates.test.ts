import { describe, expect, it } from "vitest";

import {
  addDays,
  addMonths,
  daysInMonth,
  diffDays,
  endOfMonth,
  formatIsoDate,
  inclusiveDays,
  isIsoDate,
  isWithin,
  relativeDays,
  todayIn,
} from "@/lib/domain/dates";
import {
  applyBasisPoints,
  formatPaise,
  formatPaiseAscii,
  formatPaiseForExport,
  parseAmountToPaise,
  roundPaise,
  rupeesToPaise,
  sumPaise,
} from "@/lib/domain/money";
import { normaliseHeader, parseCsv, toCsv } from "@/lib/csv";

describe("money", () => {
  it("converts rupees to whole paise", () => {
    expect(rupeesToPaise(8500)).toBe(850000);
    expect(rupeesToPaise(1234.56)).toBe(123456);
  });

  it("rounds half away from zero", () => {
    expect(roundPaise(10.5)).toBe(11);
    expect(roundPaise(-10.5)).toBe(-11);
    expect(roundPaise(10.4)).toBe(10);
  });

  it("reads amounts the way people type them", () => {
    expect(parseAmountToPaise("12,500")).toBe(1250000);
    expect(parseAmountToPaise("₹ 12,500.50")).toBe(1250050);
    expect(parseAmountToPaise(" 900 ")).toBe(90000);
    expect(parseAmountToPaise("-250")).toBe(-25000);
  });

  it("rejects text that is not an amount", () => {
    expect(parseAmountToPaise("")).toBeNull();
    expect(parseAmountToPaise("nine thousand")).toBeNull();
    expect(parseAmountToPaise("12.345")).toBeNull();
    expect(parseAmountToPaise(undefined)).toBeNull();
    expect(parseAmountToPaise(Number.NaN)).toBeNull();
  });

  it("hides decimals for whole rupees and shows them otherwise", () => {
    expect(formatPaise(850000)).toBe("₹8,500");
    expect(formatPaise(850050)).toBe("₹8,500.50");
    expect(formatPaise(850000, { alwaysShowPaise: true })).toBe("₹8,500.00");
  });

  it("uses an ASCII amount for PDFs, which cannot encode the rupee sign", () => {
    expect(formatPaiseAscii(123456789)).toBe("INR 12,34,567.89");
    expect(formatPaiseAscii(-50000)).toBe("-INR 500.00");
  });

  it("exports a plain number with two decimals", () => {
    expect(formatPaiseForExport(850050)).toBe("8500.50");
  });

  it("adds amounts exactly, with no floating point drift", () => {
    const amounts = Array.from({ length: 300 }, () => 333);
    expect(sumPaise(amounts)).toBe(99900);
  });

  it("applies a percentage through basis points", () => {
    expect(applyBasisPoints(500000, 200)).toBe(10000);
    expect(applyBasisPoints(333333, 250)).toBe(8333);
  });
});

describe("dates", () => {
  it("validates ISO dates, including impossible ones", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("13-12-2026")).toBe(false);
  });

  it("knows the length of a month, leap years included", () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
  });

  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("clamps when adding months to the end of a long month", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-03-15", -3)).toBe("2025-12-15");
  });

  it("counts days exclusively and inclusively", () => {
    expect(diffDays("2026-04-01", "2026-04-30")).toBe(29);
    expect(inclusiveDays("2026-04-01", "2026-04-30")).toBe(30);
    expect(diffDays("2026-04-30", "2026-04-01")).toBe(-29);
  });

  it("finds the end of a month and tests ranges", () => {
    expect(endOfMonth("2026-02-10")).toBe("2026-02-28");
    expect(isWithin("2026-04-15", "2026-04-01", "2026-04-30")).toBe(true);
    expect(isWithin("2026-05-01", "2026-04-01", "2026-04-30")).toBe(false);
  });

  it("uses the property's timezone for today, not the server's", () => {
    // 19:00 UTC on 12 December is already the 13th in India.
    const instant = new Date("2026-12-12T19:00:00Z");
    expect(todayIn("Asia/Kolkata", instant)).toBe("2026-12-13");
    expect(todayIn("UTC", instant)).toBe("2026-12-12");
  });

  it("formats dates for people and copes with nothing", () => {
    expect(formatIsoDate("2026-04-09")).toBe("09 Apr 2026");
    expect(formatIsoDate(null)).toBe("—");
    expect(relativeDays("2026-04-10", "2026-04-10")).toBe("today");
    expect(relativeDays("2026-04-10", "2026-04-11")).toBe("tomorrow");
    expect(relativeDays("2026-04-10", "2026-04-03")).toBe("7 days ago");
  });
});

describe("csv", () => {
  it("reads quoted fields, embedded commas and newlines", () => {
    const parsed = parseCsv(
      'name,note\r\n"Mehta, Aarav","Line one\nLine two"\r\n"He said ""hello""",plain\r\n',
    );
    expect(parsed.rows).toEqual([
      { name: "Mehta, Aarav", note: "Line one\nLine two" },
      { name: 'He said "hello"', note: "plain" },
    ]);
  });

  it("strips a byte order mark and normalises headers", () => {
    const parsed = parseCsv("﻿Monthly Rent (₹),Phone Number\n8500,9876543210\n");
    expect(parsed.headers).toEqual(["monthly_rent", "phone_number"]);
    expect(parsed.rows[0].monthly_rent).toBe("8500");
  });

  it("ignores blank lines", () => {
    const parsed = parseCsv("name\n\nAarav\n\n");
    expect(parsed.rows).toEqual([{ name: "Aarav" }]);
  });

  it("matches header spellings loosely", () => {
    expect(normaliseHeader("  Opening Balance ")).toBe("opening_balance");
    expect(normaliseHeader("joined_on")).toBe("joined_on");
  });

  it("quotes what needs quoting when writing", () => {
    const csv = toCsv(
      [
        { key: "name", label: "name" },
        { key: "note", label: "note" },
      ],
      [{ name: "Mehta, Aarav", note: 'He said "hello"' }],
    );
    expect(csv).toBe('name,note\r\n"Mehta, Aarav","He said ""hello"""\r\n');
  });

  it("defuses a value a spreadsheet would treat as a formula", () => {
    const csv = toCsv([{ key: "note", label: "note" }], [{ note: "=1+1" }]);
    expect(csv).toContain("'=1+1");
  });

  it("writes an empty cell for a missing value", () => {
    const csv = toCsv(
      [
        { key: "a", label: "a" },
        { key: "b", label: "b" },
      ],
      [{ a: "x" }],
    );
    expect(csv).toBe("a,b\r\nx,\r\n");
  });
});
