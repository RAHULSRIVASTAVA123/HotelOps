import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { sql } from "drizzle-orm";

import type { DatabaseHandle } from "./client";

const MIGRATIONS_DIR = path.join(process.cwd(), "migrations");

const LEDGER_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  name        text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);`;

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/**
 * Applies every .sql file in migrations/ that has not run yet, in filename
 * order, each inside its own transaction. Already-applied files are skipped, so
 * this is safe to run on every boot and on every deployment.
 */
export async function runMigrations(handle: DatabaseHandle): Promise<MigrationResult> {
  await handle.execute(LEDGER_TABLE);

  const rows = await handle.db.execute(sql`SELECT name FROM schema_migrations`);
  const alreadyApplied = new Set(extractRows<{ name: string }>(rows).map((row) => row.name));

  const files = (await readdir(MIGRATIONS_DIR))
    .filter((file) => file.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  const result: MigrationResult = { applied: [], skipped: [] };

  for (const file of files) {
    if (alreadyApplied.has(file)) {
      result.skipped.push(file);
      continue;
    }
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
    await handle.execute(
      ["BEGIN;", sql, `INSERT INTO schema_migrations (name) VALUES ('${file}');`, "COMMIT;"].join(
        "\n",
      ),
    );
    result.applied.push(file);
  }

  return result;
}

/** Normalises the different result shapes the two drivers return. */
function extractRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === "object" && "rows" in result) {
    return ((result as { rows: T[] }).rows ?? []) as T[];
  }
  return [];
}
