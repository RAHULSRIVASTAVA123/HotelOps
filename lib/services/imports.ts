import { createHash } from "node:crypto";

import { and, asc, desc, eq } from "drizzle-orm";

import { importRows, imports, properties, residents, users } from "@/lib/db/schema";
import { parseCsv, toCsv } from "@/lib/csv";
import { isIsoDate } from "@/lib/domain/dates";
import { BILLING_CYCLES, type BillingCycle } from "@/lib/domain/enums";
import { parseAmountToPaise } from "@/lib/domain/money";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";

import { recordAudit } from "./audit";
import { assertProperty, requirePerm, withTransaction, type ServiceContext } from "./context";
import { checkInResident, reserveBed } from "./allocations";
import { createResident, findPossibleDuplicate } from "./residents";
import { listSellableBeds } from "./inventory";

export type Import = typeof imports.$inferSelect;
export type ImportRow = typeof importRows.$inferSelect;

export const IMPORT_COLUMNS = [
  { key: "name", label: "name", required: true, hint: "Resident's full name" },
  { key: "phone", label: "phone", required: true, hint: "10-digit mobile number" },
  { key: "email", label: "email", required: false, hint: "Needed for portal access" },
  { key: "gender", label: "gender", required: false, hint: "Free text" },
  { key: "joined_on", label: "joined_on", required: false, hint: "YYYY-MM-DD" },
  { key: "room_code", label: "room_code", required: false, hint: "Allocates if the bed is free" },
  { key: "bed_label", label: "bed_label", required: false, hint: "A, B, C…" },
  { key: "monthly_rent", label: "monthly_rent", required: true, hint: "Rupees, e.g. 8500" },
  { key: "deposit", label: "deposit", required: false, hint: "Rupees held as deposit" },
  {
    key: "opening_balance",
    label: "opening_balance",
    required: false,
    hint: "Dues carried over; negative means in credit",
  },
  { key: "billing_cycle", label: "billing_cycle", required: false, hint: "monthly / quarterly / semester / annual" },
  { key: "notes", label: "notes", required: false, hint: "Where the balance came from" },
] as const;

/** The downloadable template, with one filled example row. */
export function importTemplateCsv(): string {
  return toCsv(
    IMPORT_COLUMNS.map((column) => ({ key: column.key, label: column.label })),
    [
      {
        name: "Aarav Mehta",
        phone: "9876543210",
        email: "aarav@example.com",
        gender: "Male",
        joined_on: "2026-08-01",
        room_code: "101",
        bed_label: "A",
        monthly_rent: "8500",
        deposit: "10000",
        opening_balance: "0",
        billing_cycle: "monthly",
        notes: "Carried over from the register",
      },
    ],
  );
}

interface StagedRow {
  rowNumber: number;
  raw: Record<string, string>;
  errors: string[];
  warnings: string[];
}

function validateRow(raw: Record<string, string>, rowNumber: number): StagedRow {
  const errors: string[] = [];
  const warnings: string[] = [];

  const name = (raw.name ?? "").trim();
  if (name.length < 2) errors.push("name is missing");

  const phoneDigits = (raw.phone ?? "").replace(/[^\d]/g, "");
  if (phoneDigits.length < 10) errors.push("phone must have at least 10 digits");

  const email = (raw.email ?? "").trim();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push("email is not valid");

  const rent = parseAmountToPaise(raw.monthly_rent ?? "");
  if (rent === null) errors.push("monthly_rent is not a number");
  else if (rent < 0) errors.push("monthly_rent cannot be negative");

  if ((raw.deposit ?? "").trim() !== "" && parseAmountToPaise(raw.deposit) === null) {
    errors.push("deposit is not a number");
  }
  if ((raw.opening_balance ?? "").trim() !== "" && parseAmountToPaise(raw.opening_balance) === null) {
    errors.push("opening_balance is not a number");
  }
  if ((raw.joined_on ?? "").trim() !== "" && !isIsoDate(raw.joined_on.trim())) {
    errors.push("joined_on must be YYYY-MM-DD");
  }

  const cycle = (raw.billing_cycle ?? "").trim().toLowerCase();
  if (cycle && !BILLING_CYCLES.includes(cycle as BillingCycle)) {
    errors.push(`billing_cycle must be one of ${BILLING_CYCLES.join(", ")}`);
  }

  const room = (raw.room_code ?? "").trim();
  const bed = (raw.bed_label ?? "").trim();
  if (room && !bed) warnings.push("room_code without bed_label — no bed will be allocated");
  if (bed && !room) warnings.push("bed_label without room_code — no bed will be allocated");
  if (!email) warnings.push("no email — portal access cannot be sent yet");

  return { rowNumber, raw, errors, warnings };
}

export interface StageResult {
  importId: string;
  fileName: string;
  rowsTotal: number;
  rowsValid: number;
  rowsInvalid: number;
  duplicate: boolean;
  rows: StagedRow[];
  unknownColumns: string[];
  missingColumns: string[];
}

/**
 * Validates a spreadsheet and stages the result (FR-05).
 *
 * This is the dry run: nothing is written to the resident records. The same
 * file uploaded twice resolves to the same staged batch rather than a second
 * one, because the batch key is a hash of the content.
 */
export async function stageResidentImport(
  ctx: ServiceContext,
  input: { propertyId: string; fileName: string; csvText: string },
): Promise<StageResult> {
  requirePerm(ctx, "import:run");
  assertProperty(ctx, input.propertyId);

  const parsed = parseCsv(input.csvText);
  if (parsed.rows.length === 0) {
    throw new ValidationError("That file has no data rows.", {
      file: "Add at least one resident row below the header.",
    });
  }
  if (parsed.rows.length > 2000) {
    throw new ValidationError("That file has more than 2,000 rows.", {
      file: "Split the file and import it in parts.",
    });
  }

  const known = new Set(IMPORT_COLUMNS.map((column) => column.key));
  const unknownColumns = parsed.headers.filter((header) => !known.has(header as never));
  const missingColumns = IMPORT_COLUMNS.filter(
    (column) => column.required && !parsed.headers.includes(column.key),
  ).map((column) => column.key);

  if (missingColumns.length > 0) {
    throw new ValidationError(
      `The file is missing required column(s): ${missingColumns.join(", ")}.`,
      { file: `Add the ${missingColumns.join(", ")} column and upload again.` },
    );
  }

  const batchKey = createHash("sha256")
    .update(`${input.propertyId}:${input.csvText}`)
    .digest("hex")
    .slice(0, 32);

  const [existing] = await ctx.db
    .select()
    .from(imports)
    .where(and(eq(imports.orgId, ctx.actor.orgId), eq(imports.batchKey, batchKey)))
    .limit(1);

  if (existing) {
    const rows = await ctx.db
      .select()
      .from(importRows)
      .where(eq(importRows.importId, existing.id))
      .orderBy(asc(importRows.rowNumber));

    return {
      importId: existing.id,
      fileName: existing.fileName,
      rowsTotal: existing.rowsTotal,
      rowsValid: existing.rowsValid,
      rowsInvalid: existing.rowsInvalid,
      duplicate: true,
      unknownColumns,
      missingColumns: [],
      rows: rows.map((row) => ({
        rowNumber: row.rowNumber,
        raw: row.raw,
        errors: row.errors,
        warnings: [],
      })),
    };
  }

  const staged = parsed.rows.map((row, index) => validateRow(row, index + 2));

  // Duplicate phone numbers inside the file itself, which a per-row database
  // check would not catch.
  const seen = new Map<string, number>();
  for (const row of staged) {
    const digits = (row.raw.phone ?? "").replace(/[^\d]/g, "").slice(-10);
    if (!digits) continue;
    const firstSeen = seen.get(digits);
    if (firstSeen) row.errors.push(`same phone as row ${firstSeen} in this file`);
    else seen.set(digits, row.rowNumber);
  }

  // Existing residents with the same phone, so the operator sees it before
  // anything is written.
  for (const row of staged) {
    if (row.errors.length > 0) continue;
    const duplicate = await findPossibleDuplicate(
      ctx.db,
      ctx.actor.orgId,
      row.raw.phone ?? "",
      row.raw.email || null,
    );
    if (duplicate) {
      row.warnings.push(`matches existing resident ${duplicate.name} (${duplicate.code})`);
    }
  }

  const rowsValid = staged.filter((row) => row.errors.length === 0).length;

  return withTransaction(ctx, async (tx) => {
    const [record] = await tx.db
      .insert(imports)
      .values({
        orgId: ctx.actor.orgId,
        propertyId: input.propertyId,
        kind: "residents",
        fileName: input.fileName.slice(0, 180),
        batchKey,
        status: "staged",
        rowsTotal: staged.length,
        rowsValid,
        rowsInvalid: staged.length - rowsValid,
        report: { unknownColumns },
        createdBy: ctx.actor.userId,
      })
      .returning();

    await tx.db.insert(importRows).values(
      staged.map((row) => ({
        importId: record.id,
        rowNumber: row.rowNumber,
        raw: row.raw,
        errors: row.errors,
        status: row.errors.length === 0 ? "valid" : "invalid",
      })),
    );

    await recordAudit(tx, {
      action: "import.staged",
      entity: "import",
      entityId: record.id,
      propertyId: input.propertyId,
      after: {
        fileName: record.fileName,
        rowsTotal: staged.length,
        rowsValid,
        rowsInvalid: staged.length - rowsValid,
      },
    });

    return {
      importId: record.id,
      fileName: record.fileName,
      rowsTotal: staged.length,
      rowsValid,
      rowsInvalid: staged.length - rowsValid,
      duplicate: false,
      rows: staged,
      unknownColumns,
      missingColumns: [],
    };
  });
}

export interface ApplyResult {
  importId: string;
  imported: number;
  skipped: number;
  allocated: number;
  alreadyApplied: boolean;
  failures: { rowNumber: number; reason: string }[];
}

/**
 * Writes the staged rows (FR-05).
 *
 * Only rows that passed validation are written, each one inside the same
 * transaction as the whole batch. Applying the same import again does nothing,
 * so a timeout followed by a retry cannot double the register.
 */
export async function applyResidentImport(
  ctx: ServiceContext,
  importId: string,
): Promise<ApplyResult> {
  requirePerm(ctx, "import:run");

  const [record] = await ctx.db
    .select()
    .from(imports)
    .where(and(eq(imports.id, importId), eq(imports.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!record) throw new NotFoundError("That import no longer exists.");
  assertProperty(ctx, record.propertyId);

  if (record.status === "applied") {
    return {
      importId,
      imported: record.rowsImported,
      skipped: record.rowsSkipped,
      allocated: Number((record.report as { allocated?: number }).allocated ?? 0),
      alreadyApplied: true,
      failures: [],
    };
  }
  if (record.status === "discarded") {
    throw new ConflictError("That import was discarded. Upload the file again.");
  }

  const rows = await ctx.db
    .select()
    .from(importRows)
    .where(eq(importRows.importId, importId))
    .orderBy(asc(importRows.rowNumber));

  const failures: ApplyResult["failures"] = [];
  let imported = 0;
  let skipped = 0;
  let allocated = 0;

  const beds = await listSellableBeds(ctx, record.propertyId);
  const bedByKey = new Map(
    beds.map((bed) => [`${bed.roomCode.toUpperCase()}|${bed.label.toUpperCase()}`, bed]),
  );

  await withTransaction(ctx, async (tx) => {
    for (const row of rows) {
      if (row.status !== "valid") {
        skipped += 1;
        continue;
      }

      const raw = row.raw;
      try {
        const resident = await createResident(
          tx,
          {
            propertyId: record.propertyId,
            name: raw.name,
            phone: raw.phone,
            email: raw.email || "",
            gender: raw.gender || "",
            dateOfBirth: "",
            permanentAddress: "",
            emergencyContactName: "",
            emergencyContactPhone: "",
            emergencyContactRelation: "",
            rentPaise: raw.monthly_rent ?? "0",
            depositPaise: raw.deposit || "0",
            billingCycle: ((raw.billing_cycle || "monthly").toLowerCase() as BillingCycle) ?? "monthly",
            openingBalancePaise: raw.opening_balance || "0",
            openingBalanceNote: raw.notes || "Balance carried over at migration",
            joinedAt: raw.joined_on || "",
          },
          { allowDuplicate: true, importId, initialStatus: "onboarding" },
        );

        await tx.db
          .update(importRows)
          .set({ residentId: resident.id, status: "imported" })
          .where(eq(importRows.id, row.id));

        imported += 1;

        const roomCode = (raw.room_code ?? "").trim().toUpperCase();
        const bedLabel = (raw.bed_label ?? "").trim().toUpperCase();
        if (roomCode && bedLabel) {
          const bed = bedByKey.get(`${roomCode}|${bedLabel}`);
          if (!bed) {
            failures.push({
              rowNumber: row.rowNumber,
              reason: `bed ${roomCode}-${bedLabel} is not free — resident created without a bed`,
            });
          } else {
            const startDate = raw.joined_on || resident.joinedAt || undefined;
            await reserveBed(tx, {
              residentId: resident.id,
              bedId: bed.bedId,
              startDate: startDate ?? new Date().toISOString().slice(0, 10),
              rentPaise: raw.monthly_rent ?? "",
              holdHours: 0,
              reason: "Migrated from spreadsheet",
            });
            await checkInResident(tx, {
              residentId: resident.id,
              effectiveDate: startDate ?? new Date().toISOString().slice(0, 10),
              keysIssued: true,
              rulesAcknowledged: true,
              note: "Occupancy carried over from the previous register",
            });
            bedByKey.delete(`${roomCode}|${bedLabel}`);
            allocated += 1;
          }
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Could not import this row";
        failures.push({ rowNumber: row.rowNumber, reason });
        skipped += 1;
        await tx.db
          .update(importRows)
          .set({ status: "failed", errors: [...row.errors, reason] })
          .where(eq(importRows.id, row.id));
      }
    }

    await tx.db
      .update(imports)
      .set({
        status: "applied",
        rowsImported: imported,
        rowsSkipped: skipped,
        appliedAt: tx.now,
        openingBalanceSource: "Spreadsheet column opening_balance",
        report: {
          ...(record.report as Record<string, unknown>),
          allocated,
          failures,
        },
      })
      .where(eq(imports.id, importId));

    await recordAudit(tx, {
      action: "import.applied",
      entity: "import",
      entityId: importId,
      propertyId: record.propertyId,
      after: { imported, skipped, allocated, failures: failures.length },
    });
  });

  return { importId, imported, skipped, allocated, alreadyApplied: false, failures };
}

export async function discardImport(ctx: ServiceContext, importId: string): Promise<void> {
  requirePerm(ctx, "import:run");

  const [record] = await ctx.db
    .select()
    .from(imports)
    .where(and(eq(imports.id, importId), eq(imports.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!record) throw new NotFoundError("That import no longer exists.");
  if (record.status === "applied") {
    throw new ConflictError("That import has already been applied.");
  }

  await withTransaction(ctx, async (tx) => {
    await tx.db.update(imports).set({ status: "discarded" }).where(eq(imports.id, importId));
    await recordAudit(tx, {
      action: "import.discarded",
      entity: "import",
      entityId: importId,
      propertyId: record.propertyId,
    });
  });
}

export async function getImportDetail(ctx: ServiceContext, importId: string) {
  requirePerm(ctx, "import:run");

  const [record] = await ctx.db
    .select({
      record: imports,
      propertyName: properties.name,
      createdByName: users.name,
    })
    .from(imports)
    .innerJoin(properties, eq(properties.id, imports.propertyId))
    .leftJoin(users, eq(users.id, imports.createdBy))
    .where(and(eq(imports.id, importId), eq(imports.orgId, ctx.actor.orgId)))
    .limit(1);
  if (!record) throw new NotFoundError("That import no longer exists.");
  assertProperty(ctx, record.record.propertyId);

  const rows = await ctx.db
    .select({
      id: importRows.id,
      rowNumber: importRows.rowNumber,
      raw: importRows.raw,
      errors: importRows.errors,
      status: importRows.status,
      residentId: importRows.residentId,
      residentCode: residents.code,
    })
    .from(importRows)
    .leftJoin(residents, eq(residents.id, importRows.residentId))
    .where(eq(importRows.importId, importId))
    .orderBy(asc(importRows.rowNumber));

  return { ...record, rows };
}

export async function listImports(ctx: ServiceContext) {
  requirePerm(ctx, "import:run");

  return ctx.db
    .select({
      record: imports,
      propertyName: properties.name,
      createdByName: users.name,
    })
    .from(imports)
    .innerJoin(properties, eq(properties.id, imports.propertyId))
    .leftJoin(users, eq(users.id, imports.createdBy))
    .where(eq(imports.orgId, ctx.actor.orgId))
    .orderBy(desc(imports.createdAt))
    .limit(25);
}
