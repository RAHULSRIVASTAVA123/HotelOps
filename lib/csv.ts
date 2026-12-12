/**
 * Minimal RFC 4180 CSV reader and writer.
 *
 * Imports come from spreadsheets people actually keep, so quoted fields,
 * embedded commas, embedded newlines, double quotes and a UTF-8 byte order mark
 * all have to survive the trip. Exports quote anything that needs it and use
 * CRLF, which is what Excel expects.
 */

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
  /** Row count including the header, as the person sees it in their editor. */
  totalLines: number;
}

export function parseCsv(input: string): ParsedCsv {
  const text = input.replace(/^﻿/, "");
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ",") {
      record.push(field);
      field = "";
      continue;
    }
    if (char === "\r") {
      if (text[index + 1] === "\n") index += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      continue;
    }
    if (char === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      continue;
    }
    field += char;
  }

  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  const nonEmpty = records.filter((row) => row.some((value) => value.trim() !== ""));
  if (nonEmpty.length === 0) return { headers: [], rows: [], totalLines: 0 };

  const headers = nonEmpty[0].map((header) => normaliseHeader(header));
  const rows = nonEmpty.slice(1).map((values) => {
    const row: Record<string, string> = {};
    headers.forEach((header, columnIndex) => {
      row[header] = (values[columnIndex] ?? "").trim();
    });
    return row;
  });

  return { headers, rows, totalLines: nonEmpty.length };
}

/** "Monthly Rent (₹)" and "monthly_rent" map to the same column. */
export function normaliseHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function escapeField(value: string): string {
  if (value === "") return "";
  // A leading =, +, - or @ makes a spreadsheet treat the cell as a formula.
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

export function toCsv(
  headers: { key: string; label: string }[],
  rows: Record<string, string | number | null | undefined>[],
): string {
  const lines = [headers.map((header) => escapeField(header.label)).join(",")];

  for (const row of rows) {
    lines.push(
      headers
        .map((header) => {
          const value = row[header.key];
          if (value === null || value === undefined) return "";
          return escapeField(String(value));
        })
        .join(","),
    );
  }

  return `${lines.join("\r\n")}\r\n`;
}

/** Response headers for a CSV download. */
export function csvHeaders(fileName: string): Record<string, string> {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, "-");
  return {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${safe}"`,
    "Cache-Control": "no-store",
  };
}
