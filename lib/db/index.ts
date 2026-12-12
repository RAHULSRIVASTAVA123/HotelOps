import path from "node:path";

import { createDatabaseHandle, type Database, type DatabaseHandle } from "./client";
import { runMigrations } from "./migrate";

export * from "./client";
export * as schema from "./schema";

/**
 * Next.js reloads modules on every edit in development, so the handle is kept
 * on the global object. Without this the embedded engine would be started once
 * per reload and lock its data directory.
 */
const globalRef = globalThis as typeof globalThis & {
  hostelOpsDatabase?: Promise<DatabaseHandle>;
};

function resolveDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (url) return url;
  return path.join(process.cwd(), ".data", "pg");
}

async function initialise(): Promise<DatabaseHandle> {
  const handle = await createDatabaseHandle(resolveDatabaseUrl());

  // The embedded engine belongs to this machine, so bringing it up to date on
  // first use is safe and keeps local setup to a single command. Managed
  // Postgres is migrated once per deployment by scripts/migrate.ts instead, so
  // that parallel instances cannot race each other.
  if (handle.driver === "pglite") {
    await runMigrations(handle);
  }

  return handle;
}

export function getDatabaseHandle(): Promise<DatabaseHandle> {
  globalRef.hostelOpsDatabase ??= initialise();
  return globalRef.hostelOpsDatabase;
}

export async function getDb(): Promise<Database> {
  return (await getDatabaseHandle()).db;
}
