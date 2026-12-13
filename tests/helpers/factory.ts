import { eq } from "drizzle-orm";

import { permissionsForRole } from "@/lib/auth/permissions";
import type { Database, DatabaseHandle } from "@/lib/db/client";
import {
  memberships,
  membershipProperties,
  organizations,
  residents,
  subscriptions,
  users,
} from "@/lib/db/schema";
import { todayIn, type IsoDate } from "@/lib/domain/dates";
import type { RoleName } from "@/lib/domain/enums";
import { serviceContext, type ServiceActor, type ServiceContext } from "@/lib/services/context";
import { createRoom, listSellableBeds } from "@/lib/services/inventory";
import { createProperty, type Property } from "@/lib/services/properties";
import { createResident, type Resident } from "@/lib/services/residents";
import { checkInResident, reserveBed } from "@/lib/services/allocations";

/**
 * Builders for the test suite.
 *
 * Fixtures are created through the service layer wherever a service exists, so
 * a test starts from state the product could actually have produced.
 */

export interface TestOrg {
  db: Database;
  orgId: string;
  today: IsoDate;
  /** Owner context with access to every property created here. */
  owner: ServiceContext;
  propertyIds: string[];
  /** A context for any role, scoped to the properties given. */
  actorFor(options: {
    role: RoleName;
    propertyIds?: string[];
    userId?: string | null;
    now?: Date;
    residentId?: string | null;
  }): ServiceContext;
  /** Creates a staff user and returns their id (no membership rows needed). */
  createUser(name: string, email: string): Promise<string>;
  addProperty(name: string, code: string, overrides?: Partial<PropertyOptions>): Promise<Property>;
  addRooms(propertyId: string, count: number, options?: RoomOptions): Promise<void>;
  addResident(options?: ResidentOptions): Promise<Resident>;
  /** Creates a resident, reserves the next free bed and checks them in. */
  addActiveResident(options?: ResidentOptions & { startDate?: IsoDate }): Promise<Resident>;
}

interface PropertyOptions {
  noticePeriodDays: number;
  graceDays: number;
  lateFee: string;
  lateFeePercentBps: string;
  securityDeposit: string;
  billingAnchorDay: string;
}

interface RoomOptions {
  capacity?: number;
  rent?: number;
  floor?: number;
  prefix?: string;
}

interface ResidentOptions {
  propertyId?: string;
  name?: string;
  phone?: string;
  rent?: number;
  deposit?: number;
  openingBalance?: number;
  now?: Date;
}

let sequence = 0;
function next(): number {
  sequence += 1;
  return sequence;
}

export async function createTestOrg(
  handle: DatabaseHandle,
  options: { name?: string; now?: Date } = {},
): Promise<TestOrg> {
  const db = handle.db as Database;
  const now = options.now ?? new Date("2026-06-15T09:00:00+05:30");
  const today = todayIn("Asia/Kolkata", now);

  const [org] = await db
    .insert(organizations)
    .values({
      name: options.name ?? `Test Org ${next()}`,
      slug: `test-org-${next()}`,
      mode: "pg",
    })
    .returning();

  await db.insert(subscriptions).values({
    orgId: org.id,
    planCode: "professional",
    status: "active",
    bedQuota: 200,
    propertyQuota: 3,
  });

  const [ownerUser] = await db
    .insert(users)
    .values({
      email: `owner-${next()}@test.local`,
      name: "Test Owner",
      passwordHash: "scrypt$16384$8$1$AAAA$AAAA",
    })
    .returning({ id: users.id });

  await db.insert(memberships).values({
    userId: ownerUser.id,
    orgId: org.id,
    role: "owner",
    allProperties: true,
    acceptedAt: now,
  });

  const propertyIds: string[] = [];

  function actorFor(input: {
    role: RoleName;
    propertyIds?: string[];
    userId?: string | null;
    now?: Date;
    residentId?: string | null;
  }): ServiceContext {
    const actor: ServiceActor = {
      userId: input.userId === undefined ? ownerUser.id : input.userId,
      label: `Test ${input.role}`,
      role: input.role,
      orgId: org.id,
      permissions: permissionsForRole(input.role),
      propertyIds: input.propertyIds ?? propertyIds,
      residentId: input.residentId ?? null,
      timezone: "Asia/Kolkata",
    };
    return serviceContext(db, actor, input.now ?? now);
  }

  const ownerCtx = () => actorFor({ role: "owner" });

  const org_: TestOrg = {
    db,
    orgId: org.id,
    today,
    get owner() {
      return ownerCtx();
    },
    propertyIds,
    actorFor,

    async createUser(name, email) {
      const [user] = await db
        .insert(users)
        .values({ email, name, passwordHash: "scrypt$16384$8$1$AAAA$AAAA" })
        .returning({ id: users.id });
      return user.id;
    },

    async addProperty(name, code, overrides = {}) {
      const property = await createProperty(ownerCtx(), {
        name,
        code,
        addressLine: "1 Test Road",
        city: "Pune",
        state: "Maharashtra",
        pincode: "411001",
        contactPhone: "02012345678",
        contactEmail: "",
        billingCycle: "monthly",
        billingAnchorDay: overrides.billingAnchorDay ?? "1",
        noticePeriodDays: String(overrides.noticePeriodDays ?? 30),
        graceDays: String(overrides.graceDays ?? 5),
        lateFeePaise: overrides.lateFee ?? "0",
        lateFeePercentBps: overrides.lateFeePercentBps ?? "0",
        securityDepositPaise: overrides.securityDeposit ?? "10000",
        amenities: [],
      });
      propertyIds.push(property.id);
      return property;
    },

    async addRooms(propertyId, count, roomOptions = {}) {
      const prefix = roomOptions.prefix ?? "1";
      for (let index = 1; index <= count; index += 1) {
        await createRoom(ownerCtx(), {
          propertyId,
          code: `${prefix}0${index}`,
          floor: String(roomOptions.floor ?? 1),
          roomType: "double sharing",
          capacity: String(roomOptions.capacity ?? 2),
          baseRentPaise: String(roomOptions.rent ?? 9000),
          amenities: [],
          notes: "",
        });
      }
    },

    async addResident(residentOptions = {}) {
      const propertyId = residentOptions.propertyId ?? propertyIds[0];
      const ctx = residentOptions.now
        ? actorFor({ role: "owner", now: residentOptions.now })
        : ownerCtx();

      return createResident(
        ctx,
        {
          propertyId,
          name: residentOptions.name ?? `Resident ${next()}`,
          phone: residentOptions.phone ?? `90000${String(next()).padStart(5, "0")}`,
          email: "",
          gender: "",
          dateOfBirth: "",
          permanentAddress: "",
          emergencyContactName: "",
          emergencyContactPhone: "",
          emergencyContactRelation: "",
          rentPaise: String(residentOptions.rent ?? 9000),
          depositPaise: String(residentOptions.deposit ?? 0),
          billingCycle: "monthly",
          openingBalancePaise:
            residentOptions.openingBalance === undefined
              ? ""
              : String(residentOptions.openingBalance),
          openingBalanceNote: residentOptions.openingBalance ? "Carried over" : "",
          joinedAt: "",
        },
        { allowDuplicate: true },
      );
    },

    async addActiveResident(residentOptions = {}) {
      const resident = await org_.addResident(residentOptions);
      const ctx = residentOptions.now
        ? actorFor({ role: "owner", now: residentOptions.now })
        : ownerCtx();

      const beds = await listSellableBeds(ctx, resident.propertyId);
      if (beds.length === 0) throw new Error("No sellable bed for the test fixture");

      const startDate = residentOptions.startDate ?? today;
      await reserveBed(ctx, {
        residentId: resident.id,
        bedId: beds[0].bedId,
        startDate,
        rentPaise: "",
        holdHours: "0",
        reason: "",
      });
      await checkInResident(ctx, {
        residentId: resident.id,
        effectiveDate: startDate,
        keysIssued: true,
        rulesAcknowledged: true,
        note: "",
      });

      const [updated] = await db
        .select()
        .from(residents)
        .where(eq(residents.id, resident.id))
        .limit(1);
      return updated;
    },
  };

  return org_;
}

/** Links a staff user to the organisation with a role and property scope. */
export async function addStaff(
  org: TestOrg,
  options: { role: RoleName; userId: string; propertyIds?: string[]; allProperties?: boolean },
): Promise<string> {
  const [membership] = await org.db
    .insert(memberships)
    .values({
      userId: options.userId,
      orgId: org.orgId,
      role: options.role,
      allProperties: options.allProperties ?? false,
      acceptedAt: new Date(),
    })
    .returning({ id: memberships.id });

  for (const propertyId of options.propertyIds ?? []) {
    await org.db.insert(membershipProperties).values({ membershipId: membership.id, propertyId });
  }

  return membership.id;
}
