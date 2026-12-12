import { NextResponse } from "next/server";

import { requireMember } from "@/lib/auth/context";
import { csvHeaders, toCsv } from "@/lib/csv";
import { getDb } from "@/lib/db";
import { monthBounds } from "@/lib/domain/billing";
import { formatIsoDate, todayIn, type IsoDate } from "@/lib/domain/dates";
import { PAYMENT_METHOD_LABELS } from "@/lib/domain/enums";
import { formatPaiseForExport } from "@/lib/domain/money";
import { isAppError } from "@/lib/errors";
import { listInvoices } from "@/lib/services/billing";
import { actorFromSession, serviceContext, type ServiceContext } from "@/lib/services/context";
import { listExpenses } from "@/lib/services/expenses";
import { importTemplateCsv } from "@/lib/services/imports";
import { listResidentLedger } from "@/lib/services/ledger";
import { listPayments } from "@/lib/services/payments";
import { listResidents } from "@/lib/services/residents";
import { financeSummary } from "@/lib/services/reports";

/**
 * Scoped CSV exports (FR-16, and the portability requirement).
 *
 * Every export runs through the same services as the screens, so a person can
 * only ever export what they can already see. Exports are never gated by plan.
 */
export async function GET(request: Request, context: { params: Promise<{ kind: string }> }) {
  const { kind } = await context.params;
  const url = new URL(request.url);
  const query = Object.fromEntries(url.searchParams.entries());

  if (kind === "import-template") {
    return new NextResponse(importTemplateCsv(), { headers: csvHeaders("resident-import-template.csv") });
  }

  try {
    const actor = await requireMember();
    const db = await getDb();
    const ctx = serviceContext(db, actorFromSession(actor));
    const scope = query.propertyId ? [query.propertyId] : actor.properties.map((p) => p.id);
    const today = todayIn(actor.org.timezone);

    const built = await build(ctx, kind, { query, scope, today });
    if (!built) {
      return NextResponse.json({ error: "Unknown export." }, { status: 404 });
    }

    return new NextResponse(built.csv, { headers: csvHeaders(built.fileName) });
  } catch (error) {
    if (isAppError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Export failed", error);
    return NextResponse.json({ error: "Could not build that export." }, { status: 500 });
  }
}

async function build(
  ctx: ServiceContext,
  kind: string,
  options: { query: Record<string, string>; scope: string[]; today: IsoDate },
): Promise<{ csv: string; fileName: string } | null> {
  const { query, scope, today } = options;

  if (kind === "residents") {
    const { rows } = await listResidents(ctx, {
      propertyIds: scope,
      status: query.status as never,
      search: query.q,
      pageSize: 100,
    });
    return {
      fileName: `residents-${today}.csv`,
      csv: toCsv(
        [
          { key: "code", label: "code" },
          { key: "name", label: "name" },
          { key: "phone", label: "phone" },
          { key: "email", label: "email" },
          { key: "property", label: "property" },
          { key: "room", label: "room" },
          { key: "status", label: "status" },
          { key: "joined", label: "joined_on" },
          { key: "rent", label: "monthly_rent" },
          { key: "dues", label: "balance_due" },
          { key: "deposit", label: "deposit_held" },
        ],
        rows.map((row) => ({
          code: row.code,
          name: row.name,
          phone: row.phone,
          email: row.email ?? "",
          property: row.propertyName,
          room: row.roomCode ? `${row.roomCode}-${row.bedLabel}` : "",
          status: row.status,
          joined: row.joinedAt ?? "",
          rent: formatPaiseForExport(row.rentPaise),
          dues: formatPaiseForExport(row.balance.duesPaise),
          deposit: formatPaiseForExport(row.balance.depositHeldPaise),
        })),
      ),
    };
  }

  if (kind === "invoices") {
    const { rows } = await listInvoices(ctx, {
      propertyIds: scope,
      status: (query.status as never) ?? "all",
      search: query.q,
      pageSize: 100,
    });
    return {
      fileName: `invoices-${today}.csv`,
      csv: toCsv(
        [
          { key: "number", label: "invoice_number" },
          { key: "resident", label: "resident" },
          { key: "code", label: "resident_code" },
          { key: "cycle", label: "cycle" },
          { key: "issued", label: "issued_on" },
          { key: "due", label: "due_on" },
          { key: "total", label: "total" },
          { key: "paid", label: "paid" },
          { key: "outstanding", label: "outstanding" },
          { key: "status", label: "status" },
        ],
        rows.map((row) => ({
          number: row.number,
          resident: row.residentName,
          code: row.residentCode,
          cycle: row.cycleKey,
          issued: row.issueDate,
          due: row.dueDate,
          total: formatPaiseForExport(row.totalPaise),
          paid: formatPaiseForExport(row.paidPaise),
          outstanding: formatPaiseForExport(row.outstandingPaise),
          status: row.overdue ? "overdue" : row.status,
        })),
      ),
    };
  }

  if (kind === "payments") {
    const { rows } = await listPayments(ctx, {
      propertyIds: scope,
      status: (query.status as never) ?? "all",
      search: query.q,
      pageSize: 100,
    });
    return {
      fileName: `payments-${today}.csv`,
      csv: toCsv(
        [
          { key: "receipt", label: "receipt_number" },
          { key: "resident", label: "resident" },
          { key: "received", label: "received_at" },
          { key: "method", label: "method" },
          { key: "amount", label: "amount" },
          { key: "fee", label: "provider_fee" },
          { key: "applied", label: "applied_to_invoices" },
          { key: "deposit", label: "is_deposit" },
          { key: "status", label: "status" },
          { key: "reference", label: "reference" },
          { key: "reconciled", label: "reconciled_at" },
        ],
        rows.map((row) => ({
          receipt: row.receiptNumber ?? "",
          resident: `${row.residentName} (${row.residentCode})`,
          received: row.receivedAt.toISOString(),
          method: PAYMENT_METHOD_LABELS[row.method],
          amount: formatPaiseForExport(row.amountPaise),
          fee: formatPaiseForExport(row.providerFeePaise),
          applied: formatPaiseForExport(row.allocatedPaise),
          deposit: row.isDeposit ? "yes" : "no",
          status: row.status,
          reference: row.reference ?? row.providerPaymentId ?? "",
          reconciled: row.reconciledAt ? row.reconciledAt.toISOString() : "",
        })),
      ),
    };
  }

  if (kind === "expenses") {
    const { rows } = await listExpenses(ctx, {
      propertyIds: scope,
      category: query.category as never,
      pageSize: 100,
    });
    return {
      fileName: `expenses-${today}.csv`,
      csv: toCsv(
        [
          { key: "spentOn", label: "spent_on" },
          { key: "property", label: "property" },
          { key: "category", label: "category" },
          { key: "vendor", label: "paid_to" },
          { key: "amount", label: "amount" },
          { key: "reference", label: "reference" },
          { key: "note", label: "note" },
        ],
        rows.map((row) => ({
          spentOn: row.spentOn,
          property: row.propertyName,
          category: row.category,
          vendor: row.vendor ?? "",
          amount: formatPaiseForExport(row.amountPaise),
          reference: row.reference ?? "",
          note: row.note ?? "",
        })),
      ),
    };
  }

  if (kind === "ledger" && query.residentId) {
    // Reading the resident first applies the ownership and scope checks.
    const { loadResident } = await import("@/lib/services/residents");
    const resident = await loadResident(ctx, query.residentId);
    const ledger = await listResidentLedger(ctx.db, resident.id);

    return {
      fileName: `statement-${resident.code}-${today}.csv`,
      csv: toCsv(
        [
          { key: "date", label: "date" },
          { key: "type", label: "type" },
          { key: "description", label: "description" },
          { key: "debit", label: "charge" },
          { key: "credit", label: "credit" },
          { key: "account", label: "account" },
          { key: "balance", label: "running_balance" },
        ],
        ledger.rows.map((entry) => ({
          date: entry.occurredAt.toISOString(),
          type: entry.type,
          description: entry.description,
          debit: formatPaiseForExport(entry.debitPaise),
          credit: formatPaiseForExport(entry.creditPaise),
          account: entry.isDeposit ? "deposit" : "operating",
          balance: entry.isDeposit ? "" : formatPaiseForExport(entry.runningPaise),
        })),
      ),
    };
  }

  if (kind === "finance") {
    const month = monthBounds(today);
    const from = (query.from as IsoDate) ?? month.start;
    const to = (query.to as IsoDate) ?? month.end;
    const summary = await financeSummary(ctx, scope, from, to);

    return {
      fileName: `finance-${from}-to-${to}.csv`,
      csv: toCsv(
        [
          { key: "measure", label: "measure" },
          { key: "amount", label: "amount" },
        ],
        [
          { measure: `Period ${formatIsoDate(from)} to ${formatIsoDate(to)}`, amount: "" },
          { measure: "Invoiced excluding deposit", amount: formatPaiseForExport(summary.billedPaise) },
          { measure: "Deposit invoiced", amount: formatPaiseForExport(summary.depositBilledPaise) },
          { measure: "Discounts", amount: formatPaiseForExport(summary.discountPaise) },
          { measure: "Late fees", amount: formatPaiseForExport(summary.lateFeePaise) },
          { measure: "Received", amount: formatPaiseForExport(summary.receivedPaise) },
          { measure: "Of which deposit", amount: formatPaiseForExport(summary.depositReceivedPaise) },
          { measure: "Provider fees", amount: formatPaiseForExport(summary.providerFeePaise) },
          { measure: "Expenses", amount: formatPaiseForExport(summary.expensePaise) },
          { measure: "Cash surplus", amount: formatPaiseForExport(summary.cashSurplusPaise) },
          { measure: "Accrual surplus", amount: formatPaiseForExport(summary.accrualSurplusPaise) },
          { measure: "Outstanding now", amount: formatPaiseForExport(summary.outstandingPaise) },
          { measure: "Overdue now", amount: formatPaiseForExport(summary.overduePaise) },
        ],
      ),
    };
  }

  return null;
}
