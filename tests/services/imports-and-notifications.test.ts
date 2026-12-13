import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";

import type { DatabaseHandle } from "@/lib/db/client";
import { notifications, residents } from "@/lib/db/schema";
import { parseCsv } from "@/lib/csv";
import { runBillingCycle } from "@/lib/services/billing";
import { capacityByProperty } from "@/lib/services/properties";
import {
  applyResidentImport,
  discardImport,
  importTemplateCsv,
  stageResidentImport,
} from "@/lib/services/imports";
import { balanceFor } from "@/lib/services/ledger";
import {
  createAnnouncement,
  dispatchQueuedNotifications,
  listDeliveryLog,
  queueDuesReminders,
} from "@/lib/services/notifications";
import { listResidents } from "@/lib/services/residents";

import { createTestDatabase } from "../helpers/database";
import { createTestOrg, type TestOrg } from "../helpers/factory";

let handle: DatabaseHandle;
let org: TestOrg;
let propertyId: string;

const NOW = new Date("2026-06-15T09:00:00+05:30");

beforeAll(async () => {
  handle = await createTestDatabase();
});

afterAll(async () => {
  await handle?.close();
});

beforeEach(async () => {
  org = await createTestOrg(handle, { now: NOW });
  const property = await org.addProperty(`Import ${Date.now()}`, `I${Date.now() % 10000}`);
  propertyId = property.id;
  await org.addRooms(propertyId, 3, { capacity: 2, rent: 9000 });
});

const HEADER = "name,phone,email,monthly_rent,deposit,opening_balance,joined_on,room_code,bed_label,notes";

describe("staging a spreadsheet", () => {
  it("writes nothing to the resident records", async () => {
    const result = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "register.csv",
      csvText: `${HEADER}\nAarav Mehta,9876543210,aarav@example.com,8500,10000,0,2026-06-01,,,\n`,
    });

    expect(result.rowsTotal).toBe(1);
    expect(result.rowsValid).toBe(1);

    const rows = await org.db
      .select()
      .from(residents)
      .where(eq(residents.propertyId, propertyId));
    expect(rows).toHaveLength(0);
  });

  it("isolates invalid rows and keeps the valid ones", async () => {
    const result = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "mixed.csv",
      csvText:
        `${HEADER}\n` +
        `Aarav Mehta,9876543210,aarav@example.com,8500,10000,0,2026-06-01,,,\n` +
        `,9000000001,bad,8500,,,,,\n` +
        `Short Phone,123,,8500,,,,,\n` +
        `Bad Rent,9000000002,,not-a-number,,,,,\n` +
        `Bad Date,9000000003,,8500,,,31-12-2026,,\n`,
    });

    expect(result.rowsTotal).toBe(5);
    expect(result.rowsValid).toBe(1);
    expect(result.rowsInvalid).toBe(4);

    const problems = result.rows.flatMap((row) => row.errors);
    expect(problems).toContain("name is missing");
    expect(problems).toContain("phone must have at least 10 digits");
    expect(problems).toContain("monthly_rent is not a number");
    expect(problems).toContain("joined_on must be YYYY-MM-DD");
  });

  it("points at the spreadsheet's own row numbers", async () => {
    const result = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "rows.csv",
      csvText: `${HEADER}\nGood One,9000000011,,8500,,,,,\n,9000000012,,8500,,,,,\n`,
    });

    const invalid = result.rows.find((row) => row.errors.length > 0)!;
    expect(invalid.rowNumber).toBe(3);
  });

  it("flags a phone number that appears twice in the same file", async () => {
    const result = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "dupes.csv",
      csvText:
        `${HEADER}\n` +
        `First Person,9876500001,,8500,,,,,\n` +
        `Same Number,9876500001,,8500,,,,,\n`,
    });

    expect(result.rowsInvalid).toBe(1);
    expect(result.rows[1].errors[0]).toMatch(/same phone as row 2/);
  });

  it("warns when a row matches somebody already on the register", async () => {
    await org.addResident({ propertyId, name: "Existing Person", phone: "9876511111" });

    const result = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "again.csv",
      csvText: `${HEADER}\nExisting Person,9876511111,,8500,,,,,\n`,
    });

    expect(result.rowsValid).toBe(1);
    expect(result.rows[0].warnings.join(" ")).toMatch(/matches existing resident/);
  });

  it("refuses a file that is missing a required column", async () => {
    await expect(
      stageResidentImport(org.owner, {
        propertyId,
        fileName: "missing.csv",
        csvText: "name,email\nAarav,aarav@example.com\n",
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("refuses a file with no data rows", async () => {
    await expect(
      stageResidentImport(org.owner, {
        propertyId,
        fileName: "empty.csv",
        csvText: `${HEADER}\n`,
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("recognises the same file uploaded twice instead of staging it again", async () => {
    const csvText = `${HEADER}\nAarav Mehta,9876543210,,8500,,,,,\n`;

    const first = await stageResidentImport(org.owner, { propertyId, fileName: "a.csv", csvText });
    const second = await stageResidentImport(org.owner, { propertyId, fileName: "a.csv", csvText });

    expect(second.duplicate).toBe(true);
    expect(second.importId).toBe(first.importId);
  });

  it("ships a template that parses and carries every required column", () => {
    const parsed = parseCsv(importTemplateCsv());
    expect(parsed.headers).toContain("name");
    expect(parsed.headers).toContain("phone");
    expect(parsed.headers).toContain("monthly_rent");
    expect(parsed.rows).toHaveLength(1);
  });
});

describe("applying an import", () => {
  const csvText =
    `${HEADER}\n` +
    `Aarav Mehta,9876543210,aarav@example.com,8500,10000,4500,2026-06-01,101,A,From the April register\n` +
    `Diya Sharma,9876543211,,9000,10000,0,2026-06-01,,,\n` +
    `,9876543212,,9000,,,,,\n`;

  it("creates the valid rows, allocates the beds named, and skips the rest", async () => {
    const staged = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "register.csv",
      csvText,
    });
    const applied = await applyResidentImport(org.owner, staged.importId);

    expect(applied.imported).toBe(2);
    expect(applied.skipped).toBe(1);
    expect(applied.allocated).toBe(1);

    const { rows } = await listResidents(org.owner, { propertyIds: [propertyId] });
    expect(rows).toHaveLength(2);

    const aarav = rows.find((row) => row.name === "Aarav Mehta")!;
    expect(aarav.roomCode).toBe("101");
    expect(aarav.bedLabel).toBe("A");
    expect(aarav.status).toBe("active");
    expect(aarav.rentPaise).toBe(850000);

    // The opening balance starts the statement with its provenance.
    expect((await balanceFor(org.db, aarav.id)).duesPaise).toBe(450000);
  });

  it("does nothing the second time it is applied", async () => {
    const staged = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "register.csv",
      csvText,
    });

    const first = await applyResidentImport(org.owner, staged.importId);
    const second = await applyResidentImport(org.owner, staged.importId);

    expect(second.alreadyApplied).toBe(true);
    expect(second.imported).toBe(first.imported);

    const { rows } = await listResidents(org.owner, { propertyIds: [propertyId] });
    expect(rows).toHaveLength(2);
  });

  it("creates the resident but reports the problem when the bed is taken", async () => {
    await org.addActiveResident({ propertyId });
    const capacity = (await capacityByProperty(org.db, [propertyId])).get(propertyId)!;
    expect(capacity.occupied).toBe(1);

    const staged = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "clash.csv",
      // 101-A is the bed the fixture resident already holds.
      csvText: `${HEADER}\nLate Arrival,9876599999,,8500,,,2026-06-01,101,A,\n`,
    });
    const applied = await applyResidentImport(org.owner, staged.importId);

    expect(applied.imported).toBe(1);
    expect(applied.allocated).toBe(0);
    expect(applied.failures[0].reason).toMatch(/not free/);
  });

  it("will not apply an import that was discarded", async () => {
    const staged = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "discard.csv",
      csvText: `${HEADER}\nAarav Mehta,9876543210,,8500,,,,,\n`,
    });
    await discardImport(org.owner, staged.importId);

    await expect(applyResidentImport(org.owner, staged.importId)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("bills an imported resident on the next cycle", async () => {
    const staged = await stageResidentImport(org.owner, {
      propertyId,
      fileName: "billable.csv",
      csvText: `${HEADER}\nAarav Mehta,9876543210,,8500,,,2026-06-01,101,A,\n`,
    });
    await applyResidentImport(org.owner, staged.importId);

    const run = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    expect(run.created).toBe(1);
    expect(run.totalPaise).toBe(850000);
  });
});

describe("reminders and announcements", () => {
  it("queues one dues reminder per invoice per day, however often it runs", async () => {
    const resident = await org.addActiveResident({
      propertyId,
      startDate: "2026-05-01",
      now: new Date("2026-05-01T09:00:00+05:30"),
    });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-05-10" });

    const first = await queueDuesReminders(org.owner, propertyId, ["in_app"]);
    const second = await queueDuesReminders(org.owner, propertyId, ["in_app"]);

    expect(first.queued).toBe(1);
    expect(second.queued).toBe(0);
    expect(second.skipped).toBe(1);

    const messages = await org.db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.residentId, resident.id), eq(notifications.template, "dues_reminder")),
      );
    expect(messages).toHaveLength(1);
    expect(messages[0].status).toBe("sent");
  });

  it("sends nothing while every invoice is inside its due date", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    // Billed for July, which is not due until the 6th of that month.
    await runBillingCycle(org.owner, { propertyId, reference: "2026-07-05" });

    const result = await queueDuesReminders(org.owner, propertyId, ["in_app"]);
    expect(result.queued).toBe(0);
  });

  it("reaches every resident once per channel and records the delivery", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    const { recipients } = await createAnnouncement(org.owner, {
      propertyId,
      title: "Water tank cleaning",
      body: "Supply off 10am to 1pm on Sunday.",
      audience: ["resident"],
      channels: ["in_app"],
      scheduledFor: "",
      sendNow: true,
    });

    expect(recipients).toBe(2);

    await dispatchQueuedNotifications(org.owner);
    const log = await listDeliveryLog(org.owner, 10);
    expect(log.filter((entry) => entry.template === "announcement")).toHaveLength(2);
    expect(log.every((entry) => entry.status === "sent")).toBe(true);
  });

  it("records a failure when there is no address to send to", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    await createAnnouncement(org.owner, {
      propertyId,
      title: "Email test",
      body: "This one goes by email.",
      audience: ["resident"],
      channels: ["email"],
      scheduledFor: "",
      sendNow: true,
    });

    await dispatchQueuedNotifications(org.owner);

    const [message] = await org.db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.residentId, resident.id), eq(notifications.channel, "email")),
      );
    expect(message.status).toBe("failed");
    expect(message.failureReason).toBe("No email address on file");
  });

  it("holds a scheduled announcement until its time", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    await createAnnouncement(org.owner, {
      propertyId,
      title: "Next week",
      body: "Scheduled notice.",
      audience: ["resident"],
      channels: ["in_app"],
      scheduledFor: "2026-06-25T10:00:00.000Z",
      sendNow: false,
    });

    const nowResult = await dispatchQueuedNotifications(org.owner);
    expect(nowResult.sent).toBe(0);

    const later = org.actorFor({ role: "owner", now: new Date("2026-06-26T10:00:00Z") });
    const laterResult = await dispatchQueuedNotifications(later);
    expect(laterResult.sent).toBe(1);
  });
});
