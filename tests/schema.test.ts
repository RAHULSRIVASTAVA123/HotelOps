import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";

import type { DatabaseHandle } from "@/lib/db/client";
import { plans } from "@/lib/db/schema";

import { createTestDatabase } from "./helpers/database";

let handle: DatabaseHandle;

beforeAll(async () => {
  handle = await createTestDatabase();
});

afterAll(async () => {
  await handle?.close();
});

describe("migrations", () => {
  it("records every applied migration once", async () => {
    const rows = await handle.db.execute(sql`SELECT name FROM schema_migrations ORDER BY name`);
    const names = (Array.isArray(rows) ? rows : (rows as { rows: { name: string }[] }).rows).map(
      (row: { name: string }) => row.name,
    );
    expect(names).toContain("0001_init.sql");
    expect(names).toContain("0002_reference_data.sql");
    expect(new Set(names).size).toBe(names.length);
  });

  it("is idempotent when re-run", async () => {
    const { runMigrations } = await import("@/lib/db/migrate");
    const result = await runMigrations(handle);
    expect(result.applied).toEqual([]);
    expect(result.skipped.length).toBeGreaterThan(0);
  });

  it("loads the plan catalogue", async () => {
    const rows = await handle.db.select().from(plans).orderBy(plans.sortOrder);
    expect(rows.map((row) => row.code)).toEqual([
      "free",
      "starter",
      "professional",
      "business",
      "institutional",
    ]);
    expect(rows[1].pricePaise).toBe(39900);
    expect(rows[4].isQuoteOnly).toBe(true);
  });
});
