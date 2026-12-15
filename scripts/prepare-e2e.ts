import "./load-env";

import { createDatabaseHandle, defaultDatabaseUrl } from "@/lib/db/client";
import { loginAttempts } from "@/lib/db/schema";

async function main() {
  const handle = await createDatabaseHandle(defaultDatabaseUrl());
  try {
    await handle.db.delete(loginAttempts);
  } finally {
    await handle.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
