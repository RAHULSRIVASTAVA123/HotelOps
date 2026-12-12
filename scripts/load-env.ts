/**
 * Loads .env.local then .env so the CLI scripts see the same configuration as
 * the Next.js server. Values already present in the environment win.
 */
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });
