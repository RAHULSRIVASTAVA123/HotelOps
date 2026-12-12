/**
 * Applies pending migrations and exits. Run once per deployment (it is part of
 * the Vercel build command) or locally with `npm run db:migrate`.
 */
import "./load-env";

import { createDatabaseHandle } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";

async function main() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.log("DATABASE_URL is not set — the embedded database migrates itself on first use.");
    return;
  }

  const handle = await createDatabaseHandle(url);
  try {
    const result = await runMigrations(handle);
    if (result.applied.length === 0) {
      console.log(`Database already up to date (${result.skipped.length} migrations).`);
    } else {
      console.log(`Applied ${result.applied.length} migration(s): ${result.applied.join(", ")}`);
    }
  } finally {
    await handle.close();
  }
}

main().catch((error) => {
  console.error("Migration failed:", error);
  process.exit(1);
});
