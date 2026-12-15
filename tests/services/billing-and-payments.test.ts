import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, ne } from "drizzle-orm";

import type { DatabaseHandle } from "@/lib/db/client";
import { invoiceLines, invoices, payments } from "@/lib/db/schema";
import { addDays, addMonths } from "@/lib/domain/dates";
import { signPayload } from "@/lib/payments/gateway";
import {
  applyLateFees,
  createAdhocInvoice,
  listInvoices,
  openInvoicesFor,
  runBillingCycle,
  voidInvoice,
} from "@/lib/services/billing";
import { listSellableBeds } from "@/lib/services/inventory";
import { balanceFor, listResidentLedger } from "@/lib/services/ledger";
import {
  handleProviderCallback,
  listPayments,
  recordOfflinePayment,
  reversePayment,
} from "@/lib/services/payments";
import { transferResident } from "@/lib/services/allocations";

import { createTestDatabase } from "../helpers/database";
import { createTestOrg, type TestOrg } from "../helpers/factory";

let handle: DatabaseHandle;
let org: TestOrg;
let propertyId: string;

/** 15 June 2026, so a billing run on the 1st of a month is in the past. */
const NOW = new Date("2026-06-15T09:00:00+05:30");

beforeAll(async () => {
  handle = await createTestDatabase();
});

afterAll(async () => {
  await handle?.close();
});

beforeEach(async () => {
  org = await createTestOrg(handle, { now: NOW });
  const property = await org.addProperty(`Billing ${Date.now()}`, `B${Date.now() % 10000}`, {
    graceDays: 5,
    lateFee: "250",
    securityDeposit: "10000",
  });
  propertyId = property.id;
  await org.addRooms(propertyId, 4, { capacity: 2, rent: 9000 });
});

describe("billing run", () => {
  it("issues one invoice per resident for the period", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    const result = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });

    expect(result.created).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.totalPaise).toBe(2 * 900000);
    expect(result.period.cycleKey).toBe("2026-06");
  });

  it("creates nothing on a dry run", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    const preview = await runBillingCycle(org.owner, {
      propertyId,
      reference: "2026-06-10",
      dryRun: true,
    });

    expect(preview.created).toBe(1);
    expect(preview.dryRun).toBe(true);

    const rows = await org.db.select().from(invoices).where(eq(invoices.orgId, org.orgId));
    expect(rows).toHaveLength(0);
  });

  it("skips a period that already has an invoice when it is run again", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    const first = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    const second = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-18" });

    expect(first.created).toBe(1);
    expect(second.created).toBe(0);
    expect(second.skipped).toBe(1);

    const rows = await org.db.select().from(invoices).where(eq(invoices.orgId, org.orgId));
    expect(rows).toHaveLength(1);
  });

  it("prorates a mid-month move-in", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-06-16" });

    const result = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-20" });
    // 15 of 30 days held.
    expect(result.totalPaise).toBe(450000);
    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.orgId, org.orgId));
    expect(invoice.dueDate).toBe("2026-06-21");
  });

  it("splits one month across two rooms after a transfer, without charging twice", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    const target = (await listSellableBeds(org.owner, propertyId))[0];

    await transferResident(org.owner, {
      residentId: resident.id,
      toBedId: target.bedId,
      effectiveDate: "2026-06-16",
      rentPaise: "12000",
      reason: "Moved to a larger room",
    });

    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-20" });

    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.residentId, resident.id));
    const lines = await org.db
      .select()
      .from(invoiceLines)
      .where(and(eq(invoiceLines.invoiceId, invoice.id), eq(invoiceLines.kind, "rent")));

    expect(lines).toHaveLength(2);
    // 15 days at 9,000 plus 15 days at 12,000.
    expect(invoice.subtotalPaise).toBe(450000 + 600000);
  });

  it("charges the security deposit once, on the first invoice only", async () => {
    const resident = await org.addActiveResident({
      propertyId,
      startDate: "2026-05-01",
      deposit: 10000,
      now: new Date("2026-05-01T09:00:00+05:30"),
    });

    await runBillingCycle(org.owner, { propertyId, reference: "2026-05-10" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });

    const depositLines = await org.db
      .select({ amountPaise: invoiceLines.amountPaise })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
      .where(and(eq(invoices.residentId, resident.id), eq(invoiceLines.kind, "deposit")));

    expect(depositLines).toHaveLength(1);
    expect(depositLines[0].amountPaise).toBe(1000000);
  });

  it("does not bill an onboarding resident who has not moved in", async () => {
    await org.addResident({ propertyId });
    const result = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    expect(result.created).toBe(0);
    expect(result.lines).toHaveLength(0);
  });

  it("charges nothing when the stay starts after the period ends", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-07-01" });
    const result = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });

    expect(result.created).toBe(0);
    expect(result.lines[0]?.status).toBe("no_charge");
    expect(result.lines[0]?.reason).toMatch(/No bed held/);
  });

  it("posts the invoice total to the resident ledger as a single charge", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });

    const balance = await balanceFor(org.db, resident.id);
    expect(balance.duesPaise).toBe(900000);
  });

  it("carries an opening balance into the statement with its provenance", async () => {
    const resident = await org.addResident({ propertyId, openingBalance: 4500 });
    const ledger = await listResidentLedger(org.db, resident.id);

    expect(ledger.duesPaise).toBe(450000);
    expect(ledger.rows[0].type).toBe("opening_balance");
    expect(ledger.rows[0].reason).toBe("Carried over");
  });
});

describe("late fees", () => {
  it("adds one fee per overdue invoice, however often it runs", async () => {
    const resident = await org.addActiveResident({
      propertyId,
      startDate: "2026-05-01",
      now: new Date("2026-05-01T09:00:00+05:30"),
    });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-05-10" });

    const first = await applyLateFees(org.owner, propertyId, "2026-06-15");
    const second = await applyLateFees(org.owner, propertyId, "2026-06-15");

    expect(first.applied).toBe(1);
    expect(first.totalPaise).toBe(25000);
    expect(second.applied).toBe(0);

    const balance = await balanceFor(org.db, resident.id);
    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.residentId, resident.id));
    expect(invoice.lateFeePaise).toBe(25000);
    expect(balance.duesPaise).toBe(invoice.totalPaise);
  });

  it("leaves an invoice inside its grace period alone", async () => {
    await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });

    const result = await applyLateFees(org.owner, propertyId, "2026-06-03");
    expect(result.applied).toBe(0);
  });
});

describe("recording payments", () => {
  async function residentWithInvoice(startDate = "2026-06-01") {
    const resident = await org.addActiveResident({ propertyId, startDate });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    return resident;
  }

  it("settles the invoice and clears the balance", async () => {
    const resident = await residentWithInvoice();

    const result = await recordOfflinePayment(org.owner, {
      residentId: resident.id,
      amount: "9000",
      method: "upi",
      receivedOn: "2026-06-12",
      reference: "UPI123",
      notes: "",
      isDeposit: false,
      invoiceId: "",
      idempotencyKey: "receipt-1",
    });

    expect(result.appliedPaise).toBe(900000);
    expect(result.payment.receiptNumber).toMatch(/^RCP-/);

    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.residentId, resident.id));
    expect(invoice.status).toBe("paid");
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(0);
  });

  it("leaves the right dues after a part payment", async () => {
    const resident = await residentWithInvoice();

    await recordOfflinePayment(org.owner, {
      residentId: resident.id,
      amount: "4000",
      method: "cash",
      receivedOn: "2026-06-12",
      reference: "",
      notes: "",
      isDeposit: false,
      invoiceId: "",
      idempotencyKey: "receipt-part",
    });

    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.residentId, resident.id));
    expect(invoice.status).toBe("part_paid");
    expect(invoice.paidPaise).toBe(400000);
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(500000);
  });

  it("resolves a repeated submission to the same receipt", async () => {
    const resident = await residentWithInvoice();
    const input = {
      residentId: resident.id,
      amount: "9000",
      method: "upi" as const,
      receivedOn: "2026-06-12",
      reference: "",
      notes: "",
      isDeposit: false,
      invoiceId: "",
      idempotencyKey: "double-click",
    };

    const first = await recordOfflinePayment(org.owner, input);
    const second = await recordOfflinePayment(org.owner, input);

    expect(second.duplicate).toBe(true);
    expect(second.payment.id).toBe(first.payment.id);

    const rows = await org.db.select().from(payments).where(eq(payments.residentId, resident.id));
    expect(rows).toHaveLength(1);
  });

  it("holds money with no invoice to settle as an advance", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    const result = await recordOfflinePayment(org.owner, {
      residentId: resident.id,
      amount: "5000",
      method: "cash",
      receivedOn: "2026-06-12",
      reference: "",
      notes: "",
      isDeposit: false,
      invoiceId: "",
      idempotencyKey: "advance-1",
    });

    expect(result.appliedPaise).toBe(0);
    expect(result.advancePaise).toBe(500000);
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(-500000);
  });

  it("keeps a deposit out of dues and in the deposit account", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    await recordOfflinePayment(org.owner, {
      residentId: resident.id,
      amount: "10000",
      method: "bank_transfer",
      receivedOn: "2026-06-12",
      reference: "",
      notes: "",
      isDeposit: true,
      invoiceId: "",
      idempotencyKey: "deposit-1",
    });

    const balance = await balanceFor(org.db, resident.id);
    expect(balance.depositHeldPaise).toBe(1000000);
    expect(balance.duesPaise).toBe(0);
  });

  it("recognises the deposit portion of an invoice only once it is paid", async () => {
    const resident = await org.addActiveResident({
      propertyId,
      startDate: "2026-06-01",
      deposit: 10000,
    });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });

    // Rent 9,000 plus deposit 10,000 = 19,000 invoiced.
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(1900000);

    await recordOfflinePayment(org.owner, {
      residentId: resident.id,
      amount: "19000",
      method: "upi",
      receivedOn: "2026-06-12",
      reference: "",
      notes: "",
      isDeposit: false,
      invoiceId: "",
      idempotencyKey: "deposit-invoice-1",
    });

    const balance = await balanceFor(org.db, resident.id);
    expect(balance.duesPaise).toBe(0);
    expect(balance.depositHeldPaise).toBe(1000000);
  });

  it("refuses a payment dated in the future", async () => {
    const resident = await residentWithInvoice();
    await expect(
      recordOfflinePayment(org.owner, {
        residentId: resident.id,
        amount: "9000",
        method: "cash",
        receivedOn: addDays(org.today, 5),
        reference: "",
        notes: "",
        isDeposit: false,
        invoiceId: "",
        idempotencyKey: "future-1",
      }),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("puts the invoice and the ledger back when a payment is reversed", async () => {
    const resident = await residentWithInvoice();
    const result = await recordOfflinePayment(org.owner, {
      residentId: resident.id,
      amount: "9000",
      method: "cheque",
      receivedOn: "2026-06-12",
      reference: "CHQ-9",
      notes: "",
      isDeposit: false,
      invoiceId: "",
      idempotencyKey: "cheque-1",
    });

    await reversePayment(org.owner, result.payment.id, "Cheque bounced");

    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.residentId, resident.id));
    expect(invoice.status).toBe("issued");
    expect(invoice.paidPaise).toBe(0);
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(900000);

    const [payment] = await org.db
      .select()
      .from(payments)
      .where(eq(payments.id, result.payment.id));
    expect(payment.status).toBe("reversed");

    // The original entries stay; the correction is a new pair of entries.
    const ledger = await listResidentLedger(org.db, resident.id);
    expect(ledger.rows.some((entry) => entry.type === "reversal")).toBe(true);
    expect(ledger.rows.some((entry) => entry.type === "payment")).toBe(true);
  });
});

describe("the provider callback", () => {
  async function startIntent(residentId: string, amountPaise: number) {
    const { createPaymentIntent } = await import("@/lib/services/payments");
    return createPaymentIntent(org.owner, { residentId, amountPaise });
  }

  it("settles the payment and applies it to the oldest invoice", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    const intent = await startIntent(resident.id, 900000);

    const result = await handleProviderCallback(org.db, {
      providerPaymentId: intent.providerPaymentId,
      orgId: org.orgId,
      residentId: resident.id,
      invoiceId: null,
      amountPaise: 900000,
      outcome: "succeeded",
      feePaise: 18000,
    });

    expect(result.status).toBe("applied");
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(0);
  });

  it("treats a repeated callback as a no-op rather than a second receipt", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    const intent = await startIntent(resident.id, 900000);

    const callback = {
      providerPaymentId: intent.providerPaymentId,
      orgId: org.orgId,
      residentId: resident.id,
      invoiceId: null,
      amountPaise: 900000,
      outcome: "succeeded" as const,
      feePaise: 18000,
    };

    const first = await handleProviderCallback(org.db, callback);
    const second = await handleProviderCallback(org.db, callback);

    expect(first.status).toBe("applied");
    expect(second.status).toBe("duplicate");

    const succeeded = await org.db
      .select()
      .from(payments)
      .where(and(eq(payments.residentId, resident.id), eq(payments.status, "succeeded")));
    expect(succeeded).toHaveLength(1);
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(0);
  });

  it("records a decline without taking any money", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    const intent = await startIntent(resident.id, 900000);

    const result = await handleProviderCallback(org.db, {
      providerPaymentId: intent.providerPaymentId,
      orgId: org.orgId,
      residentId: resident.id,
      invoiceId: null,
      amountPaise: 900000,
      outcome: "failed",
      failureReason: "Card declined",
    });

    expect(result.status).toBe("failed_recorded");
    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(900000);

    const failed = await listPayments(org.owner, { propertyIds: [propertyId], status: "failed" });
    expect(failed.rows).toHaveLength(1);
  });

  it("ignores a callback for a payment it does not know", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    const result = await handleProviderCallback(org.db, {
      providerPaymentId: "pay_does_not_exist",
      orgId: org.orgId,
      residentId: resident.id,
      invoiceId: null,
      amountPaise: 100,
      outcome: "succeeded",
    });
    expect(result.status).toBe("unknown_payment");
  });

  it("signs a body the same way twice and differently for different bodies", () => {
    expect(signPayload('{"a":1}')).toBe(signPayload('{"a":1}'));
    expect(signPayload('{"a":1}')).not.toBe(signPayload('{"a":2}'));
  });
});

describe("invoice corrections", () => {
  it("voids an unpaid invoice and reverses the charge", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.residentId, resident.id));

    await voidInvoice(org.owner, invoice.id, "Issued against the wrong resident");

    expect((await balanceFor(org.db, resident.id)).duesPaise).toBe(0);
    const open = await openInvoicesFor(org.db, resident.id);
    expect(open).toHaveLength(0);
  });

  it("refuses to void an invoice that has money against it", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    await recordOfflinePayment(org.owner, {
      residentId: resident.id,
      amount: "2000",
      method: "cash",
      receivedOn: "2026-06-12",
      reference: "",
      notes: "",
      isDeposit: false,
      invoiceId: "",
      idempotencyKey: "part-void",
    });

    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.residentId, resident.id));

    await expect(voidInvoice(org.owner, invoice.id, "Mistake")).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("lets a voided period be billed again", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });
    await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    const [invoice] = await org.db
      .select()
      .from(invoices)
      .where(eq(invoices.residentId, resident.id));
    await voidInvoice(org.owner, invoice.id, "Wrong rent");

    const rerun = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    expect(rerun.created).toBe(1);

    const live = await org.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.residentId, resident.id), ne(invoices.status, "void")));
    expect(live).toHaveLength(1);
  });

  it("issues a one-off invoice outside the rent cycle", async () => {
    const resident = await org.addActiveResident({ propertyId, startDate: "2026-06-01" });

    const invoice = await createAdhocInvoice(org.owner, {
      residentId: resident.id,
      dueDate: addDays(org.today, 7),
      notes: "October electricity",
      lines: [
        { kind: "utility", description: "Electricity, 240 units", amount: "1800" },
        { kind: "discount", description: "Goodwill adjustment", amount: "300" },
      ],
    });

    expect(invoice.subtotalPaise).toBe(180000);
    expect(invoice.discountPaise).toBe(30000);
    expect(invoice.totalPaise).toBe(150000);

    const monthly = await runBillingCycle(org.owner, { propertyId, reference: "2026-06-10" });
    expect(monthly.created).toBe(1);

    const all = await listInvoices(org.owner, { residentId: resident.id, status: "all" });
    expect(all.rows).toHaveLength(2);
  });
});

describe("cycle anchors", () => {
  it("bills a property whose period starts on the 5th", async () => {
    const property = await org.addProperty("Anchored", "ANC", { billingAnchorDay: "5" });
    await org.addRooms(property.id, 1, { capacity: 1, rent: 6000 });
    await org.addActiveResident({ propertyId: property.id, startDate: "2026-06-05" });

    const result = await runBillingCycle(org.owner, {
      propertyId: property.id,
      reference: "2026-06-20",
    });

    expect(result.period.periodStart).toBe("2026-06-05");
    expect(result.period.periodEnd).toBe(addDays(addMonths("2026-06-05", 1), -1));
    expect(result.totalPaise).toBe(600000);
  });
});
