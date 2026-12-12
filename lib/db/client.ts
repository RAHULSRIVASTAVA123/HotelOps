import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";

import * as schema from "./schema";

export type Schema = typeof schema;
export type Relations = ExtractTablesWithRelations<Schema>;

/**
 * The app talks to Postgres through this type only, so the same service code
 * runs against the embedded engine used for local development and tests and
 * against the managed Postgres used in production.
 */
export type Database = PgDatabase<PgQueryResultHKT, Schema, Relations>;
export type Transaction = PgTransaction<PgQueryResultHKT, Schema, Relations>;

/** Accepts either a pool-backed handle or an open transaction. */
export type DbHandle = Database | Transaction;

export type Driver = "pglite" | "postgres";

export interface DatabaseHandle {
  db: Database;
  driver: Driver;
  /** Runs one or more statements without parameters (used by the migrator). */
  execute(sql: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Creates a database handle.
 *
 * `url` picks the driver: a postgres:// URL uses the network driver, anything
 * else (including no URL) starts the embedded engine. `:memory:` keeps the
 * embedded engine in memory, which is what the test suite uses so that each
 * file gets a clean database.
 */
export async function createDatabaseHandle(url?: string): Promise<DatabaseHandle> {
  if (url && /^postgres(ql)?:\/\//.test(url)) {
    const [{ drizzle }, postgresModule] = await Promise.all([
      import("drizzle-orm/postgres-js"),
      import("postgres"),
    ]);
    const postgres = postgresModule.default;
    const client = postgres(url, {
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
      idle_timeout: 20,
      connect_timeout: 15,
      prepare: false,
    });
    const db = drizzle(client, { schema }) as unknown as Database;
    return {
      db,
      driver: "postgres",
      async execute(statements) {
        await client.unsafe(statements).simple();
      },
      async close() {
        await client.end({ timeout: 5 });
      },
    };
  }

  const [{ drizzle }, { PGlite }] = await Promise.all([
    import("drizzle-orm/pglite"),
    import("@electric-sql/pglite"),
  ]);
  const dataDir = !url || url === ":memory:" ? "memory://" : url;
  const client = new PGlite(dataDir);
  await client.waitReady;
  const db = drizzle(client, { schema }) as unknown as Database;
  return {
    db,
    driver: "pglite",
    async execute(statements) {
      await client.exec(statements);
    },
    async close() {
      await client.close();
    },
  };
}
