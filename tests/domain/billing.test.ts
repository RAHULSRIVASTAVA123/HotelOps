import { describe, expect, it } from "vitest";

import {
  computeExitDate,
  computeLateFee,
  nextCycle,
  planPaymentAllocation,
  prorateRent,
  resolveCycle,
  computeSettlement,
} from "@/lib/domain/billing";
import type { IsoDate } from "@/lib/domain/dates";

describe("resolveCycle", () => {
  it("treats an anchor of 1 as a calendar month", () => {
    const period = resolveCycle({ cycle: "monthly", anchorDay: 1, reference: "2026-03-17" });
    expect(period).toMatchObject({
      cycleKey: "2026-03",
      periodStart: "2026-03-01",
      periodEnd: "2026-03-31",
      label: "March 2026",
    });
  });

  it("runs from the anchor day to the day before it", () => {
    const period = resolveCycle({ cycle: "monthly", anchorDay: 5, reference: "2026-03-17" });
    expect(period.periodStart).toBe("2026-03-05");
    expect(period.periodEnd).toBe("2026-04-04");
  });

  it("looks back when the reference is before the anchor day", () => {
    const period = resolveCycle({ cycle: "monthly", anchorDay: 10, reference: "2026-03-03" });
    expect(period.periodStart).toBe("2026-02-10");
    expect(period.periodEnd).toBe("2026-03-09");
  });

  it("adds the grace period to the due date", () => {
    const period = resolveCycle({
      cycle: "monthly",
      anchorDay: 1,
      reference: "2026-03-17",
      graceDays: 5,
    });
    expect(period.issueDate).toBe("2026-03-01");
    expect(period.dueDate).toBe("2026-03-06");
  });

  it("handles February in a leap year", () => {
    const period = resolveCycle({ cycle: "monthly", anchorDay: 1, reference: "2028-02-10" });
    expect(period.periodEnd).toBe("2028-02-29");
  });

  it("aligns quarters to a fixed grid regardless of the reference", () => {
    const may = resolveCycle({ cycle: "quarterly", anchorDay: 1, reference: "2026-05-20" });
    const june = resolveCycle({ cycle: "quarterly", anchorDay: 1, reference: "2026-06-02" });
    expect(may.periodStart).toBe("2026-04-01");
    expect(may.periodEnd).toBe("2026-06-30");
    expect(june.cycleKey).toBe(may.cycleKey);
  });

  it("gives multi-month cycles a distinct key from a monthly one", () => {
    const monthly = resolveCycle({ cycle: "monthly", anchorDay: 1, reference: "2026-01-05" });
    const semester = resolveCycle({ cycle: "semester", anchorDay: 1, reference: "2026-01-05" });
    expect(monthly.cycleKey).toBe("2026-01");
    expect(semester.cycleKey).toBe("2026-01+6m");
  });

  it("moves to the next period without leaving a gap", () => {
    const period = resolveCycle({ cycle: "monthly", anchorDay: 5, reference: "2026-03-17" });
    const following = nextCycle(period, "monthly", 5);
    expect(following.periodStart).toBe("2026-04-05");
  });
});

describe("prorateRent", () => {
  const period = { periodStart: "2026-04-01" as IsoDate, periodEnd: "2026-04-30" as IsoDate };

  it("charges the whole rent for a full period", () => {
    const result = prorateRent({ rentPaise: 900000, ...period });
    expect(result.amountPaise).toBe(900000);
    expect(result.isFullPeriod).toBe(true);
  });

  it("charges only the days held after a mid-period move-in", () => {
    const result = prorateRent({ rentPaise: 900000, ...period, occupancyStart: "2026-04-16" });
    expect(result.chargedDays).toBe(15);
    expect(result.periodDays).toBe(30);
    expect(result.amountPaise).toBe(450000);
  });

  it("charges nothing when the stay does not overlap the period", () => {
    const result = prorateRent({ rentPaise: 900000, ...period, occupancyStart: "2026-05-02" });
    expect(result.amountPaise).toBe(0);
    expect(result.chargedDays).toBe(0);
  });

  it("splits a transfer so the two halves add up to one full month", () => {
    const before = prorateRent({ rentPaise: 900000, ...period, occupancyEnd: "2026-04-14" });
    const after = prorateRent({ rentPaise: 900000, ...period, occupancyStart: "2026-04-15" });
    expect(before.chargedDays + after.chargedDays).toBe(30);
    expect(before.amountPaise + after.amountPaise).toBe(900000);
  });

  it("keeps a transfer to a dearer room within one period's worth of days", () => {
    const oldRoom = prorateRent({ rentPaise: 750000, ...period, occupancyEnd: "2026-04-09" });
    const newRoom = prorateRent({ rentPaise: 1100000, ...period, occupancyStart: "2026-04-10" });
    expect(oldRoom.chargedDays).toBe(9);
    expect(newRoom.chargedDays).toBe(21);
    expect(oldRoom.amountPaise).toBe(Math.round((750000 * 9) / 30));
    expect(newRoom.amountPaise).toBe(Math.round((1100000 * 21) / 30));
  });

  it("rounds to whole paise", () => {
    const result = prorateRent({
      rentPaise: 1000000,
      periodStart: "2026-03-01",
      periodEnd: "2026-03-31",
      occupancyStart: "2026-03-02",
    });
    expect(Number.isInteger(result.amountPaise)).toBe(true);
    expect(result.amountPaise).toBe(967742);
  });

  it("refuses a period that ends before it starts", () => {
    expect(() =>
      prorateRent({ rentPaise: 1000, periodStart: "2026-04-30", periodEnd: "2026-04-01" }),
    ).toThrow(RangeError);
  });
});

describe("computeLateFee", () => {
  it("charges nothing before the due date", () => {
    expect(
      computeLateFee({
        outstandingPaise: 500000,
        dueDate: "2026-04-05",
        asOf: "2026-04-05",
        flatPaise: 25000,
        percentBps: 0,
      }),
    ).toBe(0);
  });

  it("charges nothing when the invoice is settled", () => {
    expect(
      computeLateFee({
        outstandingPaise: 0,
        dueDate: "2026-04-05",
        asOf: "2026-04-20",
        flatPaise: 25000,
        percentBps: 200,
      }),
    ).toBe(0);
  });

  it("adds a flat fee and a percentage of the outstanding amount", () => {
    expect(
      computeLateFee({
        outstandingPaise: 500000,
        dueDate: "2026-04-05",
        asOf: "2026-04-06",
        flatPaise: 25000,
        percentBps: 200,
      }),
    ).toBe(25000 + 10000);
  });

  it("does not compound with the number of days overdue", () => {
    const oneDay = computeLateFee({
      outstandingPaise: 500000,
      dueDate: "2026-04-05",
      asOf: "2026-04-06",
      flatPaise: 25000,
      percentBps: 0,
    });
    const ninetyDays = computeLateFee({
      outstandingPaise: 500000,
      dueDate: "2026-04-05",
      asOf: "2026-07-05",
      flatPaise: 25000,
      percentBps: 0,
    });
    expect(ninetyDays).toBe(oneDay);
  });
});

describe("planPaymentAllocation", () => {
  const invoices = [
    { id: "b", dueDate: "2026-03-05" as IsoDate, outstandingPaise: 500000 },
    { id: "a", dueDate: "2026-02-05" as IsoDate, outstandingPaise: 300000 },
    { id: "c", dueDate: "2026-04-05" as IsoDate, outstandingPaise: 500000 },
  ];

  it("settles the oldest invoice first", () => {
    const plan = planPaymentAllocation(300000, invoices);
    expect(plan.allocations).toEqual([{ invoiceId: "a", amountPaise: 300000 }]);
    expect(plan.unappliedPaise).toBe(0);
  });

  it("part-pays the oldest invoice rather than spreading a short payment", () => {
    const plan = planPaymentAllocation(100000, invoices);
    expect(plan.allocations).toEqual([{ invoiceId: "a", amountPaise: 100000 }]);
  });

  it("flows across invoices in order", () => {
    const plan = planPaymentAllocation(600000, invoices);
    expect(plan.allocations).toEqual([
      { invoiceId: "a", amountPaise: 300000 },
      { invoiceId: "b", amountPaise: 300000 },
    ]);
    expect(plan.appliedPaise).toBe(600000);
  });

  it("reports anything left over as an advance instead of dropping it", () => {
    const plan = planPaymentAllocation(1500000, invoices);
    expect(plan.appliedPaise).toBe(1300000);
    expect(plan.unappliedPaise).toBe(200000);
  });

  it("ignores invoices with nothing outstanding", () => {
    const plan = planPaymentAllocation(100000, [
      { id: "settled", dueDate: "2026-01-05", outstandingPaise: 0 },
      { id: "open", dueDate: "2026-02-05", outstandingPaise: 100000 },
    ]);
    expect(plan.allocations).toEqual([{ invoiceId: "open", amountPaise: 100000 }]);
  });

  it("is stable when two invoices share a due date", () => {
    const first = planPaymentAllocation(100000, [
      { id: "x2", dueDate: "2026-02-05", outstandingPaise: 100000 },
      { id: "x1", dueDate: "2026-02-05", outstandingPaise: 100000 },
    ]);
    const second = planPaymentAllocation(100000, [
      { id: "x1", dueDate: "2026-02-05", outstandingPaise: 100000 },
      { id: "x2", dueDate: "2026-02-05", outstandingPaise: 100000 },
    ]);
    expect(first.allocations).toEqual(second.allocations);
  });
});

describe("computeSettlement", () => {
  it("matches the worked example from the requirements", () => {
    // Deposit 10,000 less 2,000 of authorised deductions leaves 8,000 refundable.
    const settlement = computeSettlement({
      depositHeldPaise: 1_000_000,
      outstandingDuesPaise: 0,
      deductionsPaise: 200_000,
    });
    expect(settlement.refundablePaise).toBe(800_000);
    expect(settlement.payablePaise).toBe(0);
    expect(settlement.depositAppliedPaise).toBe(200_000);
  });

  it("applies the deposit to dues as well as deductions", () => {
    const settlement = computeSettlement({
      depositHeldPaise: 1_000_000,
      outstandingDuesPaise: 300_000,
      deductionsPaise: 200_000,
    });
    expect(settlement.refundablePaise).toBe(500_000);
    expect(settlement.depositAppliedPaise).toBe(500_000);
  });

  it("leaves an amount payable when claims exceed the deposit", () => {
    const settlement = computeSettlement({
      depositHeldPaise: 1_000_000,
      outstandingDuesPaise: 1_200_000,
      deductionsPaise: 200_000,
    });
    expect(settlement.refundablePaise).toBe(0);
    expect(settlement.payablePaise).toBe(400_000);
    expect(settlement.depositAppliedPaise).toBe(1_000_000);
  });

  it("never returns a negative refund", () => {
    const settlement = computeSettlement({
      depositHeldPaise: 0,
      outstandingDuesPaise: 500_000,
      deductionsPaise: 0,
    });
    expect(settlement.refundablePaise).toBe(0);
    expect(settlement.payablePaise).toBe(500_000);
  });

  it("returns advance credit separately from the deposit deduction", () => {
    const settlement = computeSettlement({
      depositHeldPaise: 1_200_000,
      outstandingDuesPaise: -100_000,
      deductionsPaise: 200_000,
    });

    expect(settlement.depositRefundPaise).toBe(1_000_000);
    expect(settlement.advanceCreditPaise).toBe(100_000);
    expect(settlement.refundablePaise).toBe(1_100_000);
    expect(settlement.depositAppliedPaise).toBe(200_000);
  });
});

describe("computeExitDate", () => {
  it("honours a request that already satisfies the notice period", () => {
    const result = computeExitDate({
      noticeDate: "2026-04-01",
      requestedExitDate: "2026-05-20",
      noticePeriodDays: 30,
    });
    expect(result.computedExitDate).toBe("2026-05-20");
    expect(result.shortfallDays).toBe(0);
  });

  it("applies the policy date when notice is short, and reports the shortfall", () => {
    const result = computeExitDate({
      noticeDate: "2026-04-01",
      requestedExitDate: "2026-04-10",
      noticePeriodDays: 30,
    });
    expect(result.policyExitDate).toBe("2026-05-01");
    expect(result.computedExitDate).toBe("2026-05-01");
    expect(result.shortfallDays).toBe(21);
  });

  it("allows an immediate exit when the property has no notice period", () => {
    const result = computeExitDate({
      noticeDate: "2026-04-01",
      requestedExitDate: "2026-04-01",
      noticePeriodDays: 0,
    });
    expect(result.computedExitDate).toBe("2026-04-01");
  });
});
