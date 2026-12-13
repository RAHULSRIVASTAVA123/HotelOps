import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { DatabaseHandle } from "@/lib/db/client";
import { beds, refunds, residents } from "@/lib/db/schema";
import { addDays } from "@/lib/domain/dates";
import { stayHistory } from "@/lib/services/allocations";
import { runBillingCycle } from "@/lib/services/billing";
import {
  approveSettlement,
  cancelNotice,
  completeCheckout,
  getCheckoutDetail,
  giveNotice,
  listCheckouts,
  raiseDispute,
  recordInspection,
} from "@/lib/services/checkouts";
import { balanceFor } from "@/lib/services/ledger";
import { recordOfflinePayment } from "@/lib/services/payments";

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
  const property = await org.addProperty(`Exit ${Date.now()}`, `X${Date.now() % 10000}`, {
    noticePeriodDays: 30,
    securityDeposit: "10000",
  });
  propertyId = property.id;
  await org.addRooms(propertyId, 2, { capacity: 2, rent: 9000 });
});

/** A resident who has paid a 10,000 deposit and owes nothing. */
async function residentWithDeposit(depositRupees = 10000) {
  const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
  await recordOfflinePayment(org.owner, {
    residentId: resident.id,
    amount: String(depositRupees),
    method: "bank_transfer",
    receivedOn: "2026-06-01",
    reference: "",
    notes: "",
    isDeposit: true,
    invoiceId: "",
    idempotencyKey: `deposit-${resident.id}`,
  });
  return resident;
}

describe("notice", () => {
  it("keeps the requested date and applies the policy date when notice is short", async () => {
    const resident = await residentWithDeposit();

    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 7),
      reason: "Moving for work",
    });

    expect(checkout.requestedExitDate).toBe(addDays(org.today, 7));
    expect(checkout.computedExitDate).toBe(addDays(org.today, 30));
    expect(checkout.noticePeriodDays).toBe(30);

    const [row] = await org.db.select().from(residents).where(eq(residents.id, resident.id));
    expect(row.status).toBe("notice");
  });

  it("honours a date that already satisfies the notice period", async () => {
    const resident = await residentWithDeposit();
    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 45),
      reason: "",
    });
    expect(checkout.computedExitDate).toBe(addDays(org.today, 45));
  });

  it("allows only one checkout in progress per resident", async () => {
    const resident = await residentWithDeposit();
    await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });

    await expect(
      giveNotice(org.owner, {
        residentId: resident.id,
        requestedExitDate: addDays(org.today, 50),
        reason: "",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("puts the resident back in residence when notice is withdrawn", async () => {
    const resident = await residentWithDeposit();
    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });

    await cancelNotice(org.owner, checkout.id, "Decided to stay");

    const [row] = await org.db.select().from(residents).where(eq(residents.id, resident.id));
    expect(row.status).toBe("active");

    // The withdrawn notice is kept, not deleted.
    const all = await listCheckouts(org.owner, { propertyIds: [propertyId], status: "all" });
    expect(all.some((entry) => entry.checkout.id === checkout.id)).toBe(true);
  });
});

describe("settlement", () => {
  it("returns the deposit less authorised deductions", async () => {
    const resident = await residentWithDeposit(10000);
    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });

    await recordInspection(org.owner, checkout.id, {
      note: "One window mesh torn; room otherwise fine.",
      deductions: [{ reason: "Window mesh replacement", amount: "2000" }],
    });

    const beforeApproval = await getCheckoutDetail(org.owner, checkout.id);
    expect(beforeApproval.settlement.refundablePaise).toBe(800000);

    const approved = await approveSettlement(org.owner, checkout.id, "Agreed with the resident");
    expect(approved.refundablePaise).toBe(800000);

    // The deduction is on the statement with its reason, not a silent subtraction.
    const balance = await balanceFor(org.db, resident.id);
    expect(balance.depositHeldPaise).toBe(800000);
    expect(balance.duesPaise).toBe(0);
  });

  it("uses the deposit for unpaid rent before refunding anything", async () => {
    const resident = await residentWithDeposit(10000);
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });

    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });
    await recordInspection(org.owner, checkout.id, { note: "Room clean", deductions: [] });

    const approved = await approveSettlement(org.owner, checkout.id);
    // 10,000 held less 9,000 of rent.
    expect(approved.refundablePaise).toBe(100000);
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(0);
  });

  it("leaves the resident owing when claims exceed the deposit", async () => {
    const resident = await residentWithDeposit(2000);
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });

    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });
    await recordInspection(org.owner, checkout.id, { note: "Fine", deductions: [] });
    const approved = await approveSettlement(org.owner, checkout.id);

    expect(approved.refundablePaise).toBe(0);
    // 9,000 rent less the 2,000 deposit applied.
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(700000);
  });

  it("will not approve while the settlement is disputed", async () => {
    const resident = await residentWithDeposit();
    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });
    await recordInspection(org.owner, checkout.id, {
      note: "Stained wall",
      deductions: [{ reason: "Repainting", amount: "4000" }],
    });

    await raiseDispute(org.owner, checkout.id, "The stain was there when I moved in");

    await expect(approveSettlement(org.owner, checkout.id)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("will not approve before the room has been inspected", async () => {
    const resident = await residentWithDeposit();
    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });

    await expect(approveSettlement(org.owner, checkout.id)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("replaces the deduction list when the inspection is recorded again", async () => {
    const resident = await residentWithDeposit();
    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });

    await recordInspection(org.owner, checkout.id, {
      note: "First look",
      deductions: [{ reason: "Mesh", amount: "2000" }],
    });
    await recordInspection(org.owner, checkout.id, {
      note: "Agreed after talking to the resident",
      deductions: [{ reason: "Mesh", amount: "1200" }],
    });

    const detail = await getCheckoutDetail(org.owner, checkout.id);
    expect(detail.deductions).toHaveLength(1);
    expect(detail.deductions[0].amountPaise).toBe(120000);
    expect(detail.settlement.refundablePaise).toBe(880000);
  });
});

describe("completing the checkout", () => {
  async function approvedCheckout() {
    const resident = await residentWithDeposit(10000);
    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });
    await recordInspection(org.owner, checkout.id, {
      note: "Window mesh torn",
      deductions: [{ reason: "Window mesh replacement", amount: "2000" }],
    });
    await approveSettlement(org.owner, checkout.id);
    return { resident, checkoutId: checkout.id };
  }

  it("pays the refund, releases the bed to cleaning and closes the stay", async () => {
    const { resident, checkoutId } = await approvedCheckout();

    const result = await completeCheckout(org.owner, checkoutId, {
      method: "bank_transfer",
      reference: "UTR-55",
      exitConfirmed: true,
      idempotencyKey: "refund-key-1",
    });

    expect(result.refundPaise).toBe(800000);

    const [residentRow] = await org.db
      .select()
      .from(residents)
      .where(eq(residents.id, resident.id));
    expect(residentRow.status).toBe("checked_out");

    const history = await stayHistory(org.db, resident.id);
    expect(history[0].allocation.status).toBe("closed");

    const [bedRow] = await org.db
      .select()
      .from(beds)
      .where(eq(beds.id, history[0].allocation.bedId));
    expect(bedRow.state).toBe("cleaning");

    expect((await balanceFor(org.db, resident.id)).depositHeldPaise).toBe(0);
  });

  it("will not pay the refund twice", async () => {
    const { resident, checkoutId } = await approvedCheckout();

    await completeCheckout(org.owner, checkoutId, {
      method: "bank_transfer",
      reference: "UTR-55",
      exitConfirmed: true,
      idempotencyKey: "refund-key-2",
    });

    const second = await completeCheckout(org.owner, checkoutId, {
      method: "bank_transfer",
      reference: "UTR-55",
      exitConfirmed: true,
      idempotencyKey: "refund-key-2b",
    });

    expect(second.alreadyRefunded).toBe(true);
    expect(second.refundPaise).toBe(0);

    const paid = await org.db
      .select()
      .from(refunds)
      .where(eq(refunds.residentId, resident.id));
    expect(paid).toHaveLength(1);
    expect(paid[0].amountPaise).toBe(800000);
  });

  it("requires the physical exit to be confirmed", async () => {
    const { checkoutId } = await approvedCheckout();

    await expect(
      completeCheckout(org.owner, checkoutId, {
        method: "cash",
        reference: "",
        exitConfirmed: false,
        idempotencyKey: "refund-key-3",
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("will not complete a settlement that has not been approved", async () => {
    const resident = await residentWithDeposit();
    const checkout = await giveNotice(org.owner, {
      residentId: resident.id,
      requestedExitDate: addDays(org.today, 40),
      reason: "",
    });

    await expect(
      completeCheckout(org.owner, checkout.id, {
        method: "cash",
        reference: "",
        exitConfirmed: true,
        idempotencyKey: "refund-key-4",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
