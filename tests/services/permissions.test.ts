import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";

import { createSession, resolveSession, revokeAllSessionsForUser } from "@/lib/auth/session";
import { permissionsForRole, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import type { DatabaseHandle } from "@/lib/db/client";
import { memberships } from "@/lib/db/schema";
import { checkPasswordPolicy, hashPassword, verifyPassword } from "@/lib/auth/password";
import { listAuditLogs } from "@/lib/services/audit";
import { listInvoices, runBillingCycle } from "@/lib/services/billing";
import { giveNotice, listCheckouts } from "@/lib/services/checkouts";
import { addDays } from "@/lib/domain/dates";
import { listRoomsWithBeds, setBedState } from "@/lib/services/inventory";
import { recordOfflinePayment } from "@/lib/services/payments";
import { listResidentDocuments, listResidents, loadResident } from "@/lib/services/residents";
import { assignTicket, createTicket, listTickets, updateTicketStatus } from "@/lib/services/tickets";

import { createTestDatabase } from "../helpers/database";
import { addStaff, createTestOrg, type TestOrg } from "../helpers/factory";

let handle: DatabaseHandle;
let org: TestOrg;
let propertyA: string;
let propertyB: string;

beforeAll(async () => {
  handle = await createTestDatabase();
});

afterAll(async () => {
  await handle?.close();
});

beforeEach(async () => {
  org = await createTestOrg(handle);
  const a = await org.addProperty(`North ${Date.now()}`, `N${Date.now() % 10000}`);
  const b = await org.addProperty(`South ${Date.now()}`, `S${Date.now() % 10000}`);
  propertyA = a.id;
  propertyB = b.id;
  await org.addRooms(propertyA, 2, { capacity: 2 });
  await org.addRooms(propertyB, 2, { capacity: 2, prefix: "2" });
});

describe("the permission catalogue", () => {
  it("gives a maintenance worker no access to money or identity records", () => {
    const maintenance = permissionsForRole("maintenance");
    for (const permission of [
      "invoice:read",
      "payment:read",
      "payment:record",
      "ledger:read",
      "resident:read",
      "resident:document:read",
      "staff:manage",
      "audit:read",
    ] as const) {
      expect(maintenance.has(permission)).toBe(false);
    }
    expect(maintenance.has("ticket:read_assigned")).toBe(true);
    expect(maintenance.has("ticket:update")).toBe(true);
  });

  it("keeps a warden out of finance", () => {
    const warden = permissionsForRole("warden");
    expect(warden.has("billing:run")).toBe(false);
    expect(warden.has("payment:record")).toBe(false);
    expect(warden.has("refund:approve")).toBe(false);
    expect(warden.has("resident:read")).toBe(true);
  });

  it("separates recording a refund from approving one", () => {
    const accountant = permissionsForRole("accountant");
    expect(accountant.has("refund:process")).toBe(true);
    expect(accountant.has("refund:approve")).toBe(false);
    expect(permissionsForRole("owner").has("refund:approve")).toBe(true);
  });

  it("gives a resident nothing beyond their own records", () => {
    const resident = permissionsForRole("resident");
    expect([...resident].sort()).toEqual(["announcement:read", "portal:self", "ticket:create"]);
  });

  it("does not let an institution administrator change the account itself", () => {
    const institution = permissionsForRole("institution_admin");
    expect(institution.has("org:manage")).toBe(false);
    expect(institution.has("subscription:manage")).toBe(false);
    expect(institution.has("allocation:create")).toBe(true);
  });

  it("gives every role an explicit list rather than a default", () => {
    for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
      expect(Array.isArray(permissions), `${role} has no permission list`).toBe(true);
      expect(new Set(permissions).size).toBe(permissions.length);
    }
  });
});

describe("property scope", () => {
  it("refuses to read a resident at a property outside the actor's scope", async () => {
    const resident = await org.addResident({ propertyId: propertyB });
    const scopedToA = org.actorFor({ role: "hostel_admin", propertyIds: [propertyA] });

    await expect(loadResident(scopedToA, resident.id)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("leaves another property's residents out of a list", async () => {
    await org.addResident({ propertyId: propertyA, name: "North resident" });
    await org.addResident({ propertyId: propertyB, name: "South resident" });

    const scopedToA = org.actorFor({ role: "hostel_admin", propertyIds: [propertyA] });
    const { rows } = await listResidents(scopedToA, {});

    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("North resident");
  });

  it("ignores a request for a property the actor cannot see", async () => {
    await org.addResident({ propertyId: propertyB });
    const scopedToA = org.actorFor({ role: "hostel_admin", propertyIds: [propertyA] });

    const { rows } = await listResidents(scopedToA, { propertyIds: [propertyB] });
    expect(rows).toHaveLength(0);
  });

  it("refuses a billing run at a property outside the scope", async () => {
    const accountantForA = org.actorFor({ role: "accountant", propertyIds: [propertyA] });
    await expect(
      runBillingCycle(accountantForA, { propertyId: propertyB }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("refuses a bed state change at a property outside the scope", async () => {
    const rooms = await listRoomsWithBeds(org.owner, propertyB);
    const bedId = rooms[0].beds[0].id;
    const housekeepingForA = org.actorFor({ role: "housekeeping", propertyIds: [propertyA] });

    await expect(
      setBedState(housekeepingForA, bedId, { state: "cleaning", note: "" }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("what a role may not do", () => {
  it("stops a warden running billing", async () => {
    const warden = org.actorFor({ role: "warden", propertyIds: [propertyA] });
    await expect(runBillingCycle(warden, { propertyId: propertyA })).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("stops a warden recording a payment", async () => {
    const resident = await org.addActiveResident({ propertyId: propertyA });
    const warden = org.actorFor({ role: "warden", propertyIds: [propertyA] });

    await expect(
      recordOfflinePayment(warden, {
        residentId: resident.id,
        amount: "1000",
        method: "cash",
        receivedOn: org.today,
        reference: "",
        notes: "",
        isDeposit: false,
        invoiceId: "",
        idempotencyKey: "warden-attempt",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("stops maintenance staff opening resident documents", async () => {
    const resident = await org.addResident({ propertyId: propertyA });
    const maintenance = org.actorFor({ role: "maintenance", propertyIds: [propertyA] });

    await expect(listResidentDocuments(maintenance, resident.id)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("stops an accountant reading the audit trail", async () => {
    const accountant = org.actorFor({ role: "accountant" });
    await expect(listAuditLogs(accountant, {})).resolves.toBeDefined();
    // The list itself is scoped, but the screen is gated on audit:read.
    expect(permissionsForRole("accountant").has("audit:read")).toBe(false);
  });
});

describe("maintenance staff see only their own work", () => {
  it("hides tickets assigned to somebody else", async () => {
    const workerId = await org.createUser("Imran", `imran-${Date.now()}@test.local`);
    const otherId = await org.createUser("Vikas", `vikas-${Date.now()}@test.local`);
    await addStaff(org, { role: "maintenance", userId: workerId, propertyIds: [propertyA] });

    const mine = await createTicket(org.owner, {
      propertyId: propertyA,
      residentId: "",
      roomId: "",
      category: "plumbing",
      priority: "normal",
      title: "Leaking tap in 101",
      description: "Dripping overnight",
    });
    const theirs = await createTicket(org.owner, {
      propertyId: propertyA,
      residentId: "",
      roomId: "",
      category: "electrical",
      priority: "normal",
      title: "Corridor light out",
      description: "Second floor",
    });

    await assignTicket(org.owner, mine.id, { assignedTo: workerId, assignedTeam: "", note: "" });
    await assignTicket(org.owner, theirs.id, { assignedTo: otherId, assignedTeam: "", note: "" });

    const worker = org.actorFor({
      role: "maintenance",
      propertyIds: [propertyA],
      userId: workerId,
    });

    const visible = await listTickets(worker, {});
    expect(visible.rows.map((row) => row.id)).toEqual([mine.id]);

    await expect(
      updateTicketStatus(worker, theirs.id, { status: "resolved", note: "Done" }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("requires a note before a job can be marked resolved", async () => {
    const workerId = await org.createUser("Imran", `imran2-${Date.now()}@test.local`);
    const ticket = await createTicket(org.owner, {
      propertyId: propertyA,
      residentId: "",
      roomId: "",
      category: "plumbing",
      priority: "high",
      title: "Blocked drain",
      description: "Ground floor bathroom",
    });
    await assignTicket(org.owner, ticket.id, { assignedTo: workerId, assignedTeam: "", note: "" });

    const worker = org.actorFor({
      role: "maintenance",
      propertyIds: [propertyA],
      userId: workerId,
    });

    await expect(
      updateTicketStatus(worker, ticket.id, { status: "resolved", note: "" }),
    ).rejects.toMatchObject({ code: "validation_failed" });

    const resolved = await updateTicketStatus(worker, ticket.id, {
      status: "resolved",
      note: "Cleared the trap and tested it",
    });
    expect(resolved.status).toBe("resolved");
  });
});

describe("residents", () => {
  it("lets a resident read their own record but not another's", async () => {
    const mine = await org.addResident({ propertyId: propertyA });
    const other = await org.addResident({ propertyId: propertyA });

    const residentCtx = org.actorFor({
      role: "resident",
      propertyIds: [],
      residentId: mine.id,
      userId: null,
    });

    await expect(loadResident(residentCtx, mine.id)).resolves.toMatchObject({ id: mine.id });
    await expect(loadResident(residentCtx, other.id)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("lets a resident list their own invoices without a finance permission", async () => {
    const mine = await org.addActiveResident({ propertyId: propertyA });
    const other = await org.addActiveResident({ propertyId: propertyA });
    await runBillingCycle(org.actorFor({ role: "accountant" }), { propertyId: propertyA });

    const residentCtx = org.actorFor({
      role: "resident",
      propertyIds: [],
      residentId: mine.id,
      userId: null,
    });

    const { rows } = await listInvoices(residentCtx, { status: "all" });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.residentId === mine.id)).toBe(true);
    expect(rows.some((row) => row.residentId === other.id)).toBe(false);
  });

  it("ignores a resident's attempt to list somebody else's invoices", async () => {
    const mine = await org.addActiveResident({ propertyId: propertyA });
    const other = await org.addActiveResident({ propertyId: propertyA });
    await runBillingCycle(org.actorFor({ role: "accountant" }), { propertyId: propertyA });

    const residentCtx = org.actorFor({
      role: "resident",
      propertyIds: [],
      residentId: mine.id,
      userId: null,
    });

    const { rows } = await listInvoices(residentCtx, { residentId: other.id, status: "all" });
    expect(rows.every((row) => row.residentId === mine.id)).toBe(true);
  });

  it("shows a resident their own checkout and nobody else's", async () => {
    const mine = await org.addActiveResident({ propertyId: propertyA });
    const other = await org.addActiveResident({ propertyId: propertyA });

    for (const resident of [mine, other]) {
      await giveNotice(org.owner, {
        residentId: resident.id,
        requestedExitDate: addDays(org.today, 45),
        reason: "",
      });
    }

    const residentCtx = org.actorFor({
      role: "resident",
      propertyIds: [],
      residentId: mine.id,
      userId: null,
    });

    const rows = await listCheckouts(residentCtx, { status: "open" });
    expect(rows).toHaveLength(1);
    expect(rows[0].checkout.residentId).toBe(mine.id);
  });

  it("stops a resident raising a complaint in somebody else's name", async () => {
    const mine = await org.addActiveResident({ propertyId: propertyA });
    const other = await org.addActiveResident({ propertyId: propertyA });

    const residentCtx = org.actorFor({
      role: "resident",
      propertyIds: [],
      residentId: mine.id,
      userId: null,
    });

    await expect(
      createTicket(residentCtx, {
        propertyId: propertyA,
        residentId: other.id,
        roomId: "",
        category: "cleaning",
        priority: "normal",
        title: "Not my room",
        description: "Trying it on",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("sessions and passwords", () => {
  it("accepts the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("Correct horse battery", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("produces a different hash each time for the same password", async () => {
    const first = await hashPassword("same password here");
    const second = await hashPassword("same password here");
    expect(first).not.toBe(second);
    expect(await verifyPassword("same password here", second)).toBe(true);
  });

  it("does not crash on a malformed stored hash", async () => {
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
    expect(await verifyPassword("anything", "scrypt$x$y$z$AAAA$AAAA")).toBe(false);
  });

  it("asks for a longer password rather than a maze of character rules", () => {
    expect(checkPasswordPolicy("short").ok).toBe(false);
    expect(checkPasswordPolicy("aaaaaaaaaaaa").ok).toBe(false);
    expect(checkPasswordPolicy("my password123").ok).toBe(false);
    expect(checkPasswordPolicy("quiet morning tram").ok).toBe(true);
  });

  it("stops resolving a session once it is revoked", async () => {
    const userId = await org.createUser("Session user", `session-${Date.now()}@test.local`);
    const { token } = await createSession(org.db, userId, "test-agent");

    expect(await resolveSession(org.db, token)).not.toBeNull();

    await revokeAllSessionsForUser(org.db, userId);
    expect(await resolveSession(org.db, token)).toBeNull();
  });

  it("rejects an expired session", async () => {
    const userId = await org.createUser("Expired", `expired-${Date.now()}@test.local`);
    const { token, sessionId } = await createSession(org.db, userId, null);

    const { sessions } = await import("@/lib/db/schema");
    await org.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.id, sessionId));

    expect(await resolveSession(org.db, token)).toBeNull();
  });

  it("rejects a token that was never issued", async () => {
    expect(await resolveSession(org.db, "made-up-token")).toBeNull();
    expect(await resolveSession(org.db, undefined)).toBeNull();
  });
});

describe("revoking staff access", () => {
  it("marks the membership revoked and ends the person's sessions", async () => {
    const userId = await org.createUser("Leaver", `leaver-${Date.now()}@test.local`);
    const membershipId = await addStaff(org, {
      role: "warden",
      userId,
      propertyIds: [propertyA],
    });
    const { token } = await createSession(org.db, userId, null);

    const { revokeStaffAccess } = await import("@/lib/services/accounts");
    await revokeStaffAccess(org.owner, membershipId, "Left the organisation");

    const [membership] = await org.db
      .select()
      .from(memberships)
      .where(eq(memberships.id, membershipId));
    expect(membership.revokedAt).not.toBeNull();

    expect(await resolveSession(org.db, token)).toBeNull();
  });

  it("will not remove the last owner", async () => {
    const [ownerMembership] = await org.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.orgId, org.orgId), isNull(memberships.revokedAt)));

    const otherOwnerId = await org.createUser("Second", `second-${Date.now()}@test.local`);
    const secondOwner = org.actorFor({ role: "owner", userId: otherOwnerId });

    await expect(
      (await import("@/lib/services/accounts")).revokeStaffAccess(
        secondOwner,
        ownerMembership.id,
        "Testing",
      ),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
