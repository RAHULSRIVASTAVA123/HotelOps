import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { DatabaseHandle } from "@/lib/db/client";
import { memberships, membershipProperties } from "@/lib/db/schema";
import { commandCentre, financeSummary } from "@/lib/services/reports";
import { addResidentDocument, readResidentDocument } from "@/lib/services/residents";
import { inviteStaff, revokeStaffAccess } from "@/lib/services/accounts";
import { listExpenses, recordExpense } from "@/lib/services/expenses";

import { createTestDatabase } from "../helpers/database";
import { createTestOrg, type TestOrg } from "../helpers/factory";

const NOW = new Date("2026-06-15T09:00:00+05:30");

let handle: DatabaseHandle;
let org: TestOrg;
let propertyId: string;

beforeAll(async () => {
  handle = await createTestDatabase();
});

afterAll(async () => {
  await handle?.close();
});

beforeEach(async () => {
  org = await createTestOrg(handle, { now: NOW });
  const property = await org.addProperty(`Operations ${Date.now()}`, `O${Date.now() % 10000}`);
  propertyId = property.id;
  await org.addRooms(propertyId, 1);
});

describe("resident document upload", () => {
  it("stores an allowed file and serves the same bytes only to an authorized actor", async () => {
    const resident = await org.addResident({ propertyId });
    const bytes = new TextEncoder().encode("%PDF-1.7 test document");
    const document = await addResidentDocument(org.owner, resident.id, {
      kind: "identity",
      fileName: "identity.pdf",
      mimeType: "application/pdf",
      bytes,
    });

    await expect(readResidentDocument(org.owner, document.id)).resolves.toMatchObject({
      fileName: "identity.pdf",
      mimeType: "application/pdf",
      bytes: Buffer.from(bytes),
    });

    const otherResident = await org.addResident({ propertyId });
    const otherResidentContext = org.actorFor({
      role: "resident",
      residentId: otherResident.id,
    });
    await expect(readResidentDocument(otherResidentContext, document.id)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("rejects empty and unsupported uploads", async () => {
    const resident = await org.addResident({ propertyId });
    await expect(
      addResidentDocument(org.owner, resident.id, {
        kind: "identity",
        fileName: "empty.pdf",
        mimeType: "application/pdf",
        bytes: new Uint8Array(),
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await expect(
      addResidentDocument(org.owner, resident.id, {
        kind: "identity",
        fileName: "script.html",
        mimeType: "text/html",
        bytes: new TextEncoder().encode("<script></script>"),
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });
});

describe("expense and report totals", () => {
  it("keeps the expense list, finance report and dashboard on the same total", async () => {
    await recordExpense(org.owner, {
      propertyId,
      category: "maintenance",
      vendor: "Plumber",
      amount: "100.00",
      spentOn: "2026-06-10",
      reference: "",
      note: "",
    });
    await recordExpense(org.owner, {
      propertyId,
      category: "utilities",
      vendor: "Power",
      amount: "25.50",
      spentOn: "2026-06-15",
      reference: "",
      note: "",
    });

    const expenses = await listExpenses(org.owner, { propertyIds: [propertyId] });
    const report = await financeSummary(org.owner, [propertyId], "2026-06-01", "2026-06-15");
    const dashboard = await commandCentre(org.owner, [propertyId]);

    expect(expenses.sumPaise).toBe(12550);
    expect(report.expensePaise).toBe(expenses.sumPaise);
    expect(dashboard.expensesThisMonthPaise).toBe(expenses.sumPaise);
    expect(expenses.byCategory.reduce((sum, row) => sum + row.totalPaise, 0)).toBe(
      expenses.sumPaise,
    );
  });

  it("rejects an expense dated in the future", async () => {
    await expect(
      recordExpense(org.owner, {
        propertyId,
        category: "maintenance",
        amount: "10.00",
        spentOn: "2026-06-16",
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });
});

describe("staff invitation", () => {
  it("creates a scoped staff membership that can be revoked", async () => {
    const invite = await inviteStaff(org.owner, {
      name: "New Warden",
      email: `new-warden-${Date.now()}@test.local`,
      role: "warden",
      allProperties: false,
      propertyIds: [propertyId],
    });
    expect(invite.temporaryPassword).toBeTruthy();
    expect(invite.existingUser).toBe(false);

    const [membership] = await org.db
      .select()
      .from(memberships)
      .where(eq(memberships.id, invite.membershipId));
    const scope = await org.db
      .select()
      .from(membershipProperties)
      .where(eq(membershipProperties.membershipId, invite.membershipId));
    expect(membership.role).toBe("warden");
    expect(scope.map((row) => row.propertyId)).toEqual([propertyId]);

    await revokeStaffAccess(org.owner, invite.membershipId, "Invitation verification");
    const [revoked] = await org.db
      .select()
      .from(memberships)
      .where(eq(memberships.id, invite.membershipId));
    expect(revoked.revokedAt).not.toBeNull();
  });
});
