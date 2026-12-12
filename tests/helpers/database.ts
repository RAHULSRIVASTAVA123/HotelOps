import { createDatabaseHandle, type DatabaseHandle } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";

/**
 * Starts a throwaway in-memory Postgres with the full migration set applied.
 * Every test file gets its own instance.
 */
export async function createTestDatabase(): Promise<DatabaseHandle> {
  const handle = await createDatabaseHandle(":memory:");
  await runMigrations(handle);
  return handle;
}
