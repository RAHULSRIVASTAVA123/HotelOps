import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A guard for one mistake that the rest of the suite cannot see.
 *
 * The embedded Postgres used by the tests accepts a JavaScript Date
 * interpolated into a raw `sql` template; the network driver used in
 * production does not, because a bare template placeholder carries no column
 * type for it to bind against. The comparison helpers (lt, gt, gte, lte) know
 * the column, so they are correct on both. This test fails the build rather
 * than waiting for the difference to show up in production — which is how it
 * was found the first time.
 */

const SERVICES = path.join(process.cwd(), "lib", "services");

/** `sql\`${table.column} < ${somethingThatIsNotAString}\`` */
const RAW_DATE_COMPARISON = /sql`\$\{[A-Za-z]+\.[A-Za-z]+\}\s*[<>]=?\s*\$\{\s*(ctx\.now|[A-Za-z]*(?:At|Date|Time)\b)/g;

async function serviceFiles(): Promise<string[]> {
  const entries = await readdir(SERVICES);
  return entries.filter((entry) => entry.endsWith(".ts"));
}

describe("service conventions", () => {
  it("compares timestamps with the typed helpers, not a raw sql template", async () => {
    const offenders: string[] = [];

    for (const file of await serviceFiles()) {
      const source = await readFile(path.join(SERVICES, file), "utf8");
      const lines = source.split("\n");

      lines.forEach((line, index) => {
        RAW_DATE_COMPARISON.lastIndex = 0;
        if (RAW_DATE_COMPARISON.test(line)) {
          offenders.push(`${file}:${index + 1} ${line.trim()}`);
        }
      });
    }

    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("keeps every service free of direct cookie or header access", async () => {
    const offenders: string[] = [];

    for (const file of await serviceFiles()) {
      const source = await readFile(path.join(SERVICES, file), "utf8");
      if (/from "next\/(headers|navigation)"/.test(source)) {
        offenders.push(file);
      }
    }

    // Services take an explicit context; reading the request inside one would
    // make it unusable from the scheduled job, the seed and the tests.
    expect(offenders, offenders.join(", ")).toEqual([]);
  });
});
