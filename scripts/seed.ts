/**
 * Builds the demo organisation.
 *
 * Everything goes through the same service layer the application uses, so the
 * seeded data obeys every rule the product enforces — and running this is a
 * useful end-to-end check of allocation, billing, payment and checkout.
 *
 *   npm run db:seed              seed (replaces the existing demo org)
 *   npm run db:seed -- --keep    leave an existing demo org alone
 */
import "./load-env";

import { eq } from "drizzle-orm";

import { hashPassword } from "@/lib/auth/password";
import { permissionsForRole } from "@/lib/auth/permissions";
import { createDatabaseHandle, defaultDatabaseUrl, type Database } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import {
  memberships,
  membershipProperties,
  organizations,
  properties,
  residents,
  subscriptions,
  users,
} from "@/lib/db/schema";
import { addDays, addMonths, todayIn, type IsoDate } from "@/lib/domain/dates";
import { DEMO_ACCOUNTS, DEMO_ORG_SLUG, DEMO_PASSWORD } from "@/lib/demo";
import { serviceContext, type ServiceActor, type ServiceContext } from "@/lib/services/context";
import { createProperty } from "@/lib/services/properties";
import { addBed, createRoom, listSellableBeds, setBedState } from "@/lib/services/inventory";
import { createResident, inviteResidentToPortal, setVerificationStatus } from "@/lib/services/residents";
import { checkInResident, reserveBed, transferResident } from "@/lib/services/allocations";
import { applyLateFees, openInvoicesFor, runBillingCycle } from "@/lib/services/billing";
import { newIdempotencyKey, recordOfflinePayment } from "@/lib/services/payments";
import { createTicket, assignTicket, updateTicketStatus } from "@/lib/services/tickets";
import { createAnnouncement, queueDuesReminders } from "@/lib/services/notifications";
import { recordExpense } from "@/lib/services/expenses";
import { giveNotice, recordInspection } from "@/lib/services/checkouts";
import { createSupportCase } from "@/lib/services/support";

/** Deterministic pseudo-random numbers, so the demo looks the same each time. */
function makeRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

const random = makeRandom(20_261_213);
const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];
const between = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));

const FIRST_NAMES = [
  "Aarav", "Diya", "Kabir", "Ananya", "Vihaan", "Ishita", "Rohit", "Meher", "Arjun", "Saanvi",
  "Dev", "Nisha", "Yash", "Tanvi", "Kunal", "Pooja", "Siddharth", "Riya", "Manan", "Shreya",
  "Aditya", "Neha", "Imran", "Fatima", "Rahul", "Keerthi", "Varun", "Sneha", "Gaurav", "Aisha",
  "Nikhil", "Divya", "Rehan", "Priyanka", "Sameer", "Komal",
];

const LAST_NAMES = [
  "Mehta", "Sharma", "Iyer", "Patil", "Nair", "Khan", "Reddy", "Bose", "Gupta", "Joshi",
  "Deshmukh", "Pillai", "Chawla", "Verma", "Kulkarni", "Rao", "Sheikh", "Menon",
];

async function main() {
  const keepExisting = process.argv.includes("--keep");
  const handle = await createDatabaseHandle(defaultDatabaseUrl());
  const db = handle.db as Database;

  try {
    await runMigrations(handle);

    const [existing] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, DEMO_ORG_SLUG))
      .limit(1);

    if (existing && keepExisting) {
      console.log("Demo organisation already present; leaving it as it is.");
      return;
    }
    if (existing) {
      console.log("Replacing the existing demo organisation…");
      await db.delete(organizations).where(eq(organizations.id, existing.id));
      for (const account of DEMO_ACCOUNTS) {
        await db.delete(users).where(eq(users.email, account.email));
      }
    }

    const passwordHash = await hashPassword(DEMO_PASSWORD);
    const today = todayIn("Asia/Kolkata");

    /* ---------------------------------------------------------------- *
     * Organisation, owner and plan
     * ---------------------------------------------------------------- */

    const [org] = await db
      .insert(organizations)
      .values({
        name: "Shanti Group of Residences",
        slug: DEMO_ORG_SLUG,
        mode: "pg",
        isDemo: true,
      })
      .returning();

    await db.insert(subscriptions).values({
      orgId: org.id,
      planCode: "professional",
      status: "active",
      bedQuota: 200,
      propertyQuota: 3,
      currentPeriodEnd: new Date(`${addDays(today, 18)}T00:00:00Z`),
    });

    const userIds = new Map<string, string>();
    for (const account of DEMO_ACCOUNTS) {
      const [user] = await db
        .insert(users)
        .values({
          email: account.email,
          name: account.name,
          phone: `98${between(10, 99)}0${between(10000, 99999)}`,
          passwordHash,
          isPlatformAdmin: account.role === "platform_super_admin",
        })
        .returning({ id: users.id });
      userIds.set(account.key, user.id);
    }

    const ownerId = userIds.get("owner")!;

    function contextFor(key: string, propertyIds: string[], now = new Date()): ServiceContext {
      const account = DEMO_ACCOUNTS.find((entry) => entry.key === key)!;
      const role = account.role === "platform_super_admin" ? "owner" : account.role;
      const actor: ServiceActor = {
        userId: userIds.get(key)!,
        label: account.name,
        role,
        orgId: org.id,
        permissions: permissionsForRole(role),
        propertyIds,
        timezone: "Asia/Kolkata",
      };
      return serviceContext(db, actor, now);
    }

    // The owner membership is created directly; everyone else is invited
    // through the service once the properties exist.
    const [ownerMembership] = await db
      .insert(memberships)
      .values({
        userId: ownerId,
        orgId: org.id,
        role: "owner",
        allProperties: true,
        acceptedAt: new Date(),
      })
      .returning({ id: memberships.id });
    void ownerMembership;

    let owner = contextFor("owner", []);

    /* ---------------------------------------------------------------- *
     * Properties
     * ---------------------------------------------------------------- */

    const residency = await createProperty(owner, {
      name: "Shanti Residency",
      code: "SR",
      addressLine: "14 Baner Road, Aundh",
      city: "Pune",
      state: "Maharashtra",
      pincode: "411007",
      contactPhone: "02067001200",
      contactEmail: "residency@demo.hostelops.app",
      billingCycle: "monthly",
      billingAnchorDay: 1,
      noticePeriodDays: 30,
      graceDays: 5,
      lateFeePaise: "250",
      lateFeePercentBps: 0,
      securityDepositPaise: "10000",
      amenities: ["Wi-Fi", "Laundry", "Mess", "Power backup", "CCTV in common areas"],
    });

    const heights = await createProperty(owner, {
      name: "Shanti Heights",
      code: "SH",
      addressLine: "7 Kharadi Bypass",
      city: "Pune",
      state: "Maharashtra",
      pincode: "411014",
      contactPhone: "02067001233",
      contactEmail: "heights@demo.hostelops.app",
      billingCycle: "monthly",
      billingAnchorDay: 1,
      noticePeriodDays: 30,
      graceDays: 5,
      lateFeePaise: "0",
      lateFeePercentBps: 200,
      securityDepositPaise: "12000",
      amenities: ["Wi-Fi", "Gym", "Study room", "Power backup"],
    });

    const propertyIds = [residency.id, heights.id];
    owner = contextFor("owner", propertyIds);

    for (const account of DEMO_ACCOUNTS) {
      if (account.role === "owner" || account.role === "resident") continue;
      if (account.role === "platform_super_admin") continue;

      const [membership] = await db
        .insert(memberships)
        .values({
          userId: userIds.get(account.key)!,
          orgId: org.id,
          role: account.role,
          allProperties: account.allProperties,
          invitedBy: ownerId,
          invitedAt: new Date(),
          acceptedAt: new Date(),
        })
        .returning({ id: memberships.id });

      if (!account.allProperties) {
        await db
          .insert(membershipProperties)
          .values({ membershipId: membership.id, propertyId: residency.id });
      }
    }

    /* ---------------------------------------------------------------- *
     * Rooms and beds
     * ---------------------------------------------------------------- */

    const roomPlan: { propertyId: string; code: string; floor: number; capacity: number; rent: number; type: string }[] = [];

    for (const floor of [1, 2, 3]) {
      for (let index = 1; index <= 6; index += 1) {
        const capacity = index % 3 === 0 ? 3 : 2;
        roomPlan.push({
          propertyId: residency.id,
          code: `${floor}0${index}`,
          floor,
          capacity,
          rent: capacity === 3 ? 7500 : 9000,
          type: capacity === 3 ? "triple sharing" : "double sharing",
        });
      }
    }

    for (const floor of [1, 2]) {
      for (let index = 1; index <= 5; index += 1) {
        const capacity = index === 1 ? 1 : 2;
        roomPlan.push({
          propertyId: heights.id,
          code: `B${floor}0${index}`,
          floor,
          capacity,
          rent: capacity === 1 ? 14500 : 11000,
          type: capacity === 1 ? "single" : "double sharing",
        });
      }
    }

    for (const room of roomPlan) {
      await createRoom(owner, {
        propertyId: room.propertyId,
        code: room.code,
        floor: room.floor,
        roomType: room.type,
        capacity: room.capacity,
        baseRentPaise: String(room.rent),
        amenities: room.capacity === 1 ? ["Attached bathroom", "Study desk"] : ["Study desk"],
        notes: "",
      });
    }

    // One room gets an extra bed later in its life, and a few beds are out of
    // service, so the board shows every state.
    const residencyBeds = await listSellableBeds(owner, residency.id);
    await addBed(owner, residencyBeds[0].roomId);

    const freshBeds = await listSellableBeds(owner, residency.id);
    await setBedState(owner, freshBeds[freshBeds.length - 1].bedId, {
      state: "maintenance",
      note: "Window latch broken; carpenter booked",
    });
    await setBedState(owner, freshBeds[freshBeds.length - 2].bedId, {
      state: "cleaning",
      note: "Deep clean after checkout",
    });
    await setBedState(owner, freshBeds[freshBeds.length - 3].bedId, {
      state: "blocked",
      note: "Held for a staff room",
    });

    /* ---------------------------------------------------------------- *
     * Residents, allocation and check-in
     * ---------------------------------------------------------------- */

    const admin = contextFor("admin", [residency.id]);
    const warden = contextFor("warden", [residency.id]);
    const accountant = contextFor("accountant", propertyIds);

    let nameIndex = 0;
    function nextName(): string {
      const first = FIRST_NAMES[nameIndex % FIRST_NAMES.length];
      const last = LAST_NAMES[(nameIndex * 7) % LAST_NAMES.length];
      nameIndex += 1;
      return `${first} ${last}`;
    }

    interface SeedResident {
      id: string;
      name: string;
      propertyId: string;
      joinedAt: IsoDate;
      rent: number;
    }

    const created: SeedResident[] = [];

    async function seedResident(options: {
      actorKey: string;
      propertyId: string;
      monthsAgo: number;
      rent: number;
      deposit: number;
      status: "active" | "reserved" | "onboarding";
      openingBalance?: number;
      email?: string;
      name?: string;
    }) {
      const name = options.name ?? nextName();
      const joinedAt = addDays(addMonths(today, -options.monthsAgo), between(0, 20));

      // Historical residents are created as of the day they actually moved in,
      // so the service rules that forbid heavy backdating are respected rather
      // than bypassed.
      const asOf = new Date(`${joinedAt}T10:00:00+05:30`);
      const ctx = contextFor(options.actorKey, [options.propertyId], asOf);

      const resident = await createResident(
        ctx,
        {
          propertyId: options.propertyId,
          name,
          phone: `9${between(1, 9)}${between(10000000, 99999999)}`,
          email: options.email ?? "",
          gender: pick(["Male", "Female"]),
          dateOfBirth: `${between(1996, 2006)}-0${between(1, 9)}-1${between(0, 9)}`,
          permanentAddress: `${between(1, 90)}, ${pick(["Sector 4", "MG Road", "Station Road", "Old Market"])}, ${pick(["Nagpur", "Nashik", "Indore", "Surat", "Bhopal"])}`,
          emergencyContactName: nextName(),
          emergencyContactPhone: `9${between(1, 9)}${between(10000000, 99999999)}`,
          emergencyContactRelation: pick(["Father", "Mother", "Brother", "Guardian"]),
          rentPaise: String(options.rent),
          depositPaise: String(options.deposit),
          billingCycle: "monthly",
          openingBalancePaise: options.openingBalance ? String(options.openingBalance) : "",
          openingBalanceNote: options.openingBalance ? "Carried over from the paper register" : "",
          joinedAt: options.status === "active" ? joinedAt : "",
        },
        { allowDuplicate: true },
      );

      if (options.status !== "onboarding") {
        const available = await listSellableBeds(ctx, options.propertyId);
        if (available.length === 0) return null;
        const bed = available[0];
        await reserveBed(ctx, {
          residentId: resident.id,
          bedId: bed.bedId,
          startDate: options.status === "active" ? joinedAt : addDays(today, between(1, 6)),
          rentPaise: String(options.rent),
          holdHours: options.status === "active" ? 0 : 48,
          reason: "",
        });
      }

      if (options.status === "active") {
        await checkInResident(ctx, {
          residentId: resident.id,
          effectiveDate: joinedAt,
          keysIssued: true,
          rulesAcknowledged: true,
          note: "",
        });
        await setVerificationStatus(ctx, resident.id, {
          status: "verified",
          note: "",
        });
      }

      created.push({
        id: resident.id,
        name,
        propertyId: options.propertyId,
        joinedAt,
        rent: options.rent,
      });
      return resident;
    }

    // The resident who has the portal account.
    const portalResident = await seedResident({
      actorKey: "admin",
      propertyId: residency.id,
      monthsAgo: 5,
      rent: 9000,
      deposit: 10000,
      status: "active",
      name: "Aarav Mehta",
      email: DEMO_ACCOUNTS.find((account) => account.key === "resident")!.email,
    });

    for (let index = 0; index < 20; index += 1) {
      await seedResident({
        actorKey: index % 2 === 0 ? "admin" : "owner",
        propertyId: residency.id,
        monthsAgo: between(1, 6),
        rent: pick([7500, 9000, 9500]),
        deposit: 10000,
        status: "active",
        openingBalance: index === 3 ? 450000 : undefined,
      });
    }

    for (let index = 0; index < 9; index += 1) {
      await seedResident({
        actorKey: "owner",
        propertyId: heights.id,
        monthsAgo: between(1, 4),
        rent: pick([11000, 14500]),
        deposit: 12000,
        status: "active",
      });
    }

    // Two reservations waiting for arrival, and two profiles still in onboarding.
    for (let index = 0; index < 2; index += 1) {
      await seedResident({
        actorKey: "admin",
        propertyId: residency.id,
        monthsAgo: 0,
        rent: 9000,
        deposit: 10000,
        status: "reserved",
      });
    }
    for (let index = 0; index < 2; index += 1) {
      await seedResident({
        actorKey: "admin",
        propertyId: residency.id,
        monthsAgo: 0,
        rent: 9000,
        deposit: 10000,
        status: "onboarding",
      });
    }

    if (portalResident) {
      await inviteResidentToPortal(admin, portalResident.id);
      await db
        .update(users)
        .set({ passwordHash })
        .where(eq(users.email, DEMO_ACCOUNTS.find((a) => a.key === "resident")!.email));
    }

    // One mid-month transfer, so proration has something real to work on.
    const transferCandidate = created.find((resident) => resident.propertyId === residency.id);
    const spareBeds = await listSellableBeds(warden, residency.id);
    if (transferCandidate && spareBeds.length > 0) {
      await transferResident(warden, {
        residentId: transferCandidate.id,
        toBedId: spareBeds[0].bedId,
        effectiveDate: addDays(today, -9),
        rentPaise: "",
        reason: "Moved to a quieter room at the resident's request",
      });
    }

    /* ---------------------------------------------------------------- *
     * Billing for the last three months, then payments
     * ---------------------------------------------------------------- */

    for (const monthsAgo of [3, 2, 1, 0]) {
      const reference = `${addMonths(today, -monthsAgo).slice(0, 8)}05`;
      const runCtx = contextFor("accountant", propertyIds, new Date(`${reference}T09:00:00+05:30`));
      for (const propertyId of propertyIds) {
        await runBillingCycle(runCtx, { propertyId, reference });
      }
    }

    for (const propertyId of propertyIds) {
      await applyLateFees(accountant, propertyId);
    }

    // Most residents pay; some pay partly; a few have not paid at all.
    let payerIndex = 0;
    for (const resident of created) {
      payerIndex += 1;
      const open = await openInvoicesFor(db, resident.id);
      if (open.length === 0) continue;

      // Every fifth resident is left overdue, every seventh pays part only.
      if (payerIndex % 5 === 0) continue;

      const partial = payerIndex % 7 === 0;
      const oldest = open[0];
      const amount = partial
        ? Math.round(oldest.outstandingPaise / 2 / 100)
        : Math.round(open.reduce((total, invoice) => total + invoice.outstandingPaise, 0) / 100);

      if (amount <= 0) continue;

      const payer =
        resident.propertyId === residency.id && payerIndex % 3 !== 0 ? admin : accountant;
      await recordOfflinePayment(payer, {
        residentId: resident.id,
        amount: String(amount),
        method: pick(["upi", "cash", "bank_transfer"]),
        receivedOn: addDays(today, -between(0, 12)),
        reference: `REF${between(100000, 999999)}`,
        notes: "",
        isDeposit: false,
        invoiceId: "",
        idempotencyKey: newIdempotencyKey(),
      });
    }

    /* ---------------------------------------------------------------- *
     * Maintenance, announcements, expenses
     * ---------------------------------------------------------------- */

    const maintenanceUserId = userIds.get("maintenance")!;
    const ticketSeeds: {
      category: "electrical" | "plumbing" | "furniture" | "internet" | "cleaning" | "safety";
      priority: "low" | "normal" | "high" | "emergency";
      title: string;
      description: string;
      resolve?: boolean;
      reopen?: boolean;
      assign?: boolean;
    }[] = [
      {
        category: "plumbing",
        priority: "high",
        title: "Bathroom tap leaking on the second floor",
        description: "Water pooling outside room 204 since last night.",
        assign: true,
      },
      {
        category: "electrical",
        priority: "emergency",
        title: "Burning smell from the corridor switchboard",
        description: "Sparking noise near the first-floor switchboard. Residents moved away from the area.",
        assign: true,
      },
      {
        category: "internet",
        priority: "normal",
        title: "Wi-Fi drops every evening in room 302",
        description: "Connection is unusable between 8pm and 11pm.",
        assign: true,
        resolve: true,
      },
      {
        category: "furniture",
        priority: "low",
        title: "Study chair wobbling",
        description: "Back support loose on one of the chairs in room 105.",
      },
      {
        category: "cleaning",
        priority: "normal",
        title: "Common bathroom needs a deep clean",
        description: "Second-floor common bathroom drain is slow and the floor is stained.",
        assign: true,
        resolve: true,
        reopen: true,
      },
    ];

    for (const seed of ticketSeeds) {
      const resident = pick(created.filter((entry) => entry.propertyId === residency.id));
      const ticket = await createTicket(resident ? admin : admin, {
        propertyId: residency.id,
        residentId: resident?.id ?? "",
        roomId: "",
        category: seed.category,
        priority: seed.priority,
        title: seed.title,
        description: seed.description,
      });

      if (seed.assign) {
        await assignTicket(admin, ticket.id, {
          assignedTo: maintenanceUserId,
          assignedTeam: "Maintenance",
          note: "",
        });
      }
      if (seed.resolve) {
        const maintenance = contextFor("maintenance", [residency.id]);
        await updateTicketStatus(maintenance, ticket.id, {
          status: "in_progress",
          note: "Visited the room and checked the equipment.",
        });
        await updateTicketStatus(maintenance, ticket.id, {
          status: "resolved",
          note: "Replaced the faulty part and tested it with the resident present.",
        });
      }
      if (seed.reopen) {
        await updateTicketStatus(admin, ticket.id, {
          status: "reopened",
          note: "Resident reports the problem came back the next day.",
        });
      }
    }

    await createAnnouncement(admin, {
      propertyId: residency.id,
      title: "Water tank cleaning on Sunday",
      body: "Supply will be off between 10am and 1pm on Sunday while the tanks are cleaned. Please store what you need in the morning.",
      audience: ["resident"],
      channels: ["in_app", "email"],
      scheduledFor: "",
      sendNow: true,
    });

    await createAnnouncement(owner, {
      propertyId: "",
      title: "Rent due date moves to the 5th",
      body: "From next month invoices will be issued on the 1st and are due on the 5th. Nothing else about the billing changes.",
      audience: ["resident", "warden", "accountant"],
      channels: ["in_app"],
      scheduledFor: "",
      sendNow: true,
    });

    await queueDuesReminders(admin, residency.id, ["in_app"]);

    const expenseSeeds: { category: "salary" | "utilities" | "maintenance" | "groceries" | "housekeeping"; vendor: string; amount: number; daysAgo: number }[] = [
      { category: "salary", vendor: "Monthly staff salaries", amount: 148000, daysAgo: 8 },
      { category: "utilities", vendor: "MSEDCL", amount: 42600, daysAgo: 6 },
      { category: "utilities", vendor: "Pune Municipal water", amount: 8800, daysAgo: 6 },
      { category: "groceries", vendor: "Sai Provision Stores", amount: 61500, daysAgo: 4 },
      { category: "housekeeping", vendor: "Clean Co services", amount: 18000, daysAgo: 12 },
      { category: "maintenance", vendor: "Nikam Plumbing", amount: 4300, daysAgo: 2 },
      { category: "maintenance", vendor: "Sharma Electricals", amount: 2650, daysAgo: 19 },
      { category: "utilities", vendor: "Airtel broadband", amount: 3400, daysAgo: 22 },
      { category: "groceries", vendor: "Sai Provision Stores", amount: 58900, daysAgo: 34 },
      { category: "salary", vendor: "Monthly staff salaries", amount: 148000, daysAgo: 38 },
    ];

    for (const expense of expenseSeeds) {
      await recordExpense(accountant, {
        propertyId: expense.daysAgo % 3 === 0 ? heights.id : residency.id,
        category: expense.category,
        vendor: expense.vendor,
        amount: String(expense.amount),
        spentOn: addDays(today, -expense.daysAgo),
        reference: `BILL-${between(1000, 9999)}`,
        note: "",
      });
    }

    /* ---------------------------------------------------------------- *
     * One checkout part way through the process
     * ---------------------------------------------------------------- */

    const leaving = created.find(
      (resident) => resident.propertyId === residency.id && resident.id !== portalResident?.id,
    );
    if (leaving) {
      const checkout = await giveNotice(admin, {
        residentId: leaving.id,
        requestedExitDate: addDays(today, 12),
        reason: "Moving closer to the office",
      });
      await recordInspection(admin, checkout.id, {
        note: "Room checked with the resident present. Walls repainted last year; one window mesh torn.",
        deductions: [{ reason: "Torn window mesh replacement", amount: "1200" }],
      });
    }

    await createSupportCase(owner, {
      subject: "Can we bill two residents on a shared invoice?",
      body: "Two brothers share room 103 and their family pays one amount. Is there a way to show both names on one invoice?",
      priority: "normal",
    });

    /* ---------------------------------------------------------------- *
     * Summary
     * ---------------------------------------------------------------- */

    const residentTotal = await db
      .select({ id: residents.id })
      .from(residents)
      .where(eq(residents.orgId, org.id));

    const propertyTotal = await db
      .select({ id: properties.id })
      .from(properties)
      .where(eq(properties.orgId, org.id));

    console.log("");
    console.log("Demo organisation ready.");
    console.log(`  Organisation : Shanti Group of Residences (${propertyTotal.length} properties)`);
    console.log(`  Residents    : ${residentTotal.length}`);
    console.log(`  Password     : ${DEMO_PASSWORD}`);
    console.log("  Sign in as:");
    for (const account of DEMO_ACCOUNTS) {
      console.log(`    ${account.roleLabel.padEnd(10)} ${account.email}`);
    }
    console.log("");
  } finally {
    await handle.close();
  }
}

main().catch((error) => {
  console.error("Seed failed:", error);
  process.exit(1);
});
