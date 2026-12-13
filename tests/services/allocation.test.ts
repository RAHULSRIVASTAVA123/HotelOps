import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";

import type { DatabaseHandle } from "@/lib/db/client";
import { allocations, beds, residents, stayEvents } from "@/lib/db/schema";
import { addDays } from "@/lib/domain/dates";
import { AppError } from "@/lib/errors";
import {
  cancelAllocation,
  checkInResident,
  expireHolds,
  reserveBed,
  stayHistory,
  transferResident,
} from "@/lib/services/allocations";
import { listSellableBeds, setBedState } from "@/lib/services/inventory";
import { capacityByProperty } from "@/lib/services/properties";

import { createTestDatabase } from "../helpers/database";
import { createTestOrg, type TestOrg } from "../helpers/factory";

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
  org = await createTestOrg(handle);
  const property = await org.addProperty(`Property ${Date.now()}`, `P${Date.now() % 10000}`);
  propertyId = property.id;
  await org.addRooms(propertyId, 3, { capacity: 2, rent: 9000 });
});

async function freeBeds() {
  return listSellableBeds(org.owner, propertyId);
}

describe("reserving a bed", () => {
  it("holds the bed and moves the resident to reserved", async () => {
    const resident = await org.addResident({ propertyId });
    const [bed] = await freeBeds();

    const allocation = await reserveBed(org.owner, {
      residentId: resident.id,
      bedId: bed.bedId,
      startDate: org.today,
      rentPaise: "",
      holdHours: "48",
      reason: "",
    });

    expect(allocation.status).toBe("reserved");
    expect(allocation.rentPaise).toBe(900000);
    expect(allocation.holdExpiresAt).not.toBeNull();

    const [bedRow] = await org.db.select().from(beds).where(eq(beds.id, bed.bedId));
    expect(bedRow.state).toBe("reserved");

    const [residentRow] = await org.db
      .select()
      .from(residents)
      .where(eq(residents.id, resident.id));
    expect(residentRow.status).toBe("reserved");
  });

  it("lets exactly one of two simultaneous attempts win", async () => {
    const first = await org.addResident({ propertyId });
    const second = await org.addResident({ propertyId });
    const [bed] = await freeBeds();

    const attempt = (residentId: string) =>
      reserveBed(org.owner, {
        residentId,
        bedId: bed.bedId,
        startDate: org.today,
        rentPaise: "",
        holdHours: "48",
        reason: "",
      });

    const results = await Promise.allSettled([attempt(first.id), attempt(second.id)]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const live = await org.db
      .select()
      .from(allocations)
      .where(and(eq(allocations.bedId, bed.bedId), inArray(allocations.status, ["reserved", "active"])));
    expect(live).toHaveLength(1);
  });

  it("is prevented by the database even if the service checks were bypassed", async () => {
    const first = await org.addResident({ propertyId });
    const second = await org.addResident({ propertyId });
    const [bed] = await freeBeds();

    const row = {
      orgId: org.orgId,
      propertyId,
      bedId: bed.bedId,
      status: "active" as const,
      rentPaise: 900000,
      startDate: org.today,
    };

    await org.db.insert(allocations).values({ ...row, residentId: first.id });

    await expect(
      org.db.insert(allocations).values({ ...row, residentId: second.id }),
    ).rejects.toThrow();
  });

  it("refuses a bed that is out of service", async () => {
    const resident = await org.addResident({ propertyId });
    const [bed] = await freeBeds();
    await setBedState(org.owner, bed.bedId, { state: "maintenance", note: "Leaking tap" });

    await expect(
      reserveBed(org.owner, {
        residentId: resident.id,
        bedId: bed.bedId,
        startDate: org.today,
        rentPaise: "",
        holdHours: "48",
        reason: "",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("refuses a second bed for the same resident", async () => {
    const resident = await org.addResident({ propertyId });
    const available = await freeBeds();

    await reserveBed(org.owner, {
      residentId: resident.id,
      bedId: available[0].bedId,
      startDate: org.today,
      rentPaise: "",
      holdHours: "48",
      reason: "",
    });

    await expect(
      reserveBed(org.owner, {
        residentId: resident.id,
        bedId: available[1].bedId,
        startDate: org.today,
        rentPaise: "",
        holdHours: "48",
        reason: "",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("keeps a maintenance bed out of sellable capacity", async () => {
    const before = (await capacityByProperty(org.db, [propertyId])).get(propertyId)!;
    const [bed] = await freeBeds();
    await setBedState(org.owner, bed.bedId, { state: "maintenance", note: "" });
    const after = (await capacityByProperty(org.db, [propertyId])).get(propertyId)!;

    expect(before.vacant - after.vacant).toBe(1);
    expect(after.unavailable).toBe(1);
    expect(after.beds).toBe(before.beds);
  });
});

describe("checking in", () => {
  it("activates the stay once, and a repeat changes nothing", async () => {
    const resident = await org.addResident({ propertyId });
    const [bed] = await freeBeds();
    await reserveBed(org.owner, {
      residentId: resident.id,
      bedId: bed.bedId,
      startDate: org.today,
      rentPaise: "",
      holdHours: "48",
      reason: "",
    });

    const first = await checkInResident(org.owner, {
      residentId: resident.id,
      effectiveDate: org.today,
      keysIssued: true,
      rulesAcknowledged: true,
      note: "",
    });
    const second = await checkInResident(org.owner, {
      residentId: resident.id,
      effectiveDate: org.today,
      keysIssued: true,
      rulesAcknowledged: true,
      note: "",
    });

    expect(first.alreadyCheckedIn).toBe(false);
    expect(second.alreadyCheckedIn).toBe(true);

    const [bedRow] = await org.db.select().from(beds).where(eq(beds.id, bed.bedId));
    expect(bedRow.state).toBe("occupied");

    const events = await org.db
      .select()
      .from(stayEvents)
      .where(and(eq(stayEvents.residentId, resident.id), eq(stayEvents.type, "checked_in")));
    expect(events).toHaveLength(1);
  });

  it("will not check in without the rules acknowledgement", async () => {
    const resident = await org.addResident({ propertyId });
    const [bed] = await freeBeds();
    await reserveBed(org.owner, {
      residentId: resident.id,
      bedId: bed.bedId,
      startDate: org.today,
      rentPaise: "",
      holdHours: "48",
      reason: "",
    });

    await expect(
      checkInResident(org.owner, {
        residentId: resident.id,
        effectiveDate: org.today,
        keysIssued: true,
        rulesAcknowledged: false,
        note: "",
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("refuses to backdate beyond a month", async () => {
    const resident = await org.addResident({ propertyId });
    const [bed] = await freeBeds();
    await reserveBed(org.owner, {
      residentId: resident.id,
      bedId: bed.bedId,
      startDate: org.today,
      rentPaise: "",
      holdHours: "48",
      reason: "",
    });

    await expect(
      checkInResident(org.owner, {
        residentId: resident.id,
        effectiveDate: addDays(org.today, -90),
        keysIssued: true,
        rulesAcknowledged: true,
        note: "",
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("refuses to check in a resident with no bed", async () => {
    const resident = await org.addResident({ propertyId });
    await expect(
      checkInResident(org.owner, {
        residentId: resident.id,
        effectiveDate: org.today,
        keysIssued: true,
        rulesAcknowledged: true,
        note: "",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("transfer", () => {
  it("closes the old stay and opens the new one, keeping both on the record", async () => {
    const resident = await org.addActiveResident({ propertyId });
    const target = (await freeBeds())[0];
    const effectiveDate = addDays(org.today, 3);

    const created = await transferResident(org.owner, {
      residentId: resident.id,
      toBedId: target.bedId,
      effectiveDate,
      rentPaise: "",
      reason: "Noisy room",
    });

    expect(created.status).toBe("active");
    expect(created.startDate).toBe(effectiveDate);

    const history = await stayHistory(org.db, resident.id);
    expect(history).toHaveLength(2);

    const closed = history.find((row) => row.allocation.status === "closed")!;
    expect(closed.allocation.endDate).toBe(addDays(effectiveDate, -1));

    const [oldBed] = await org.db
      .select()
      .from(beds)
      .where(eq(beds.id, closed.allocation.bedId));
    expect(oldBed.state).toBe("cleaning");

    const [newBed] = await org.db.select().from(beds).where(eq(beds.id, target.bedId));
    expect(newBed.state).toBe("occupied");
  });

  it("leaves the resident where they were when the destination is taken", async () => {
    const resident = await org.addActiveResident({ propertyId });
    const other = await org.addActiveResident({ propertyId });

    const otherAllocation = (await stayHistory(org.db, other.id))[0];

    await expect(
      transferResident(org.owner, {
        residentId: resident.id,
        toBedId: otherAllocation.allocation.bedId,
        effectiveDate: org.today,
        rentPaise: "",
        reason: "Wants a different room",
      }),
    ).rejects.toMatchObject({ code: "conflict" });

    const history = await stayHistory(org.db, resident.id);
    expect(history).toHaveLength(1);
    expect(history[0].allocation.status).toBe("active");
    expect(history[0].allocation.endDate).toBeNull();
  });

  it("refuses a transfer dated before the stay began", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: org.today });
    const target = (await freeBeds())[0];

    await expect(
      transferResident(org.owner, {
        residentId: resident.id,
        toBedId: target.bedId,
        effectiveDate: addDays(org.today, -5),
        rentPaise: "",
        reason: "Backdated by mistake",
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});

describe("holds", () => {
  it("releases a hold that has expired and frees the bed", async () => {
    const resident = await org.addResident({ propertyId });
    const [bed] = await freeBeds();

    await reserveBed(org.owner, {
      residentId: resident.id,
      bedId: bed.bedId,
      startDate: org.today,
      rentPaise: "",
      holdHours: "1",
      reason: "",
    });

    const later = org.actorFor({
      role: "owner",
      now: new Date(new Date("2026-06-15T09:00:00+05:30").getTime() + 3 * 3_600_000),
    });

    const released = await expireHolds(later);
    expect(released).toBe(1);

    const [bedRow] = await org.db.select().from(beds).where(eq(beds.id, bed.bedId));
    expect(bedRow.state).toBe("vacant");

    const [residentRow] = await org.db
      .select()
      .from(residents)
      .where(eq(residents.id, resident.id));
    expect(residentRow.status).toBe("onboarding");
  });

  it("leaves a hold that has not expired alone", async () => {
    const resident = await org.addResident({ propertyId });
    const [bed] = await freeBeds();
    await reserveBed(org.owner, {
      residentId: resident.id,
      bedId: bed.bedId,
      startDate: org.today,
      rentPaise: "",
      holdHours: "48",
      reason: "",
    });

    expect(await expireHolds(org.owner)).toBe(0);
  });

  it("releases a hold on request and makes the bed sellable again", async () => {
    const resident = await org.addResident({ propertyId });
    const [bed] = await freeBeds();
    const allocation = await reserveBed(org.owner, {
      residentId: resident.id,
      bedId: bed.bedId,
      startDate: org.today,
      rentPaise: "",
      holdHours: "48",
      reason: "",
    });

    await cancelAllocation(org.owner, allocation.id, "Changed their mind");

    const [bedRow] = await org.db.select().from(beds).where(eq(beds.id, bed.bedId));
    expect(bedRow.state).toBe("vacant");
    expect((await freeBeds()).some((entry) => entry.bedId === bed.bedId)).toBe(true);
  });

  it("will not cancel a stay that has already started", async () => {
    const resident = await org.addActiveResident({ propertyId });
    const allocation = (await stayHistory(org.db, resident.id))[0];

    await expect(
      cancelAllocation(org.owner, allocation.allocation.id, "Nope"),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
