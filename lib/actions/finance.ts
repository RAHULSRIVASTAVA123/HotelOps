"use server";

import { revalidatePath } from "next/cache";

import type { ExpenseCategory, InvoiceLineKind, PaymentMethod } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { applyLateFees, createAdhocInvoice, runBillingCycle, voidInvoice } from "@/lib/services/billing";
import { recordExpense, deleteExpense } from "@/lib/services/expenses";
import {
  markPaymentReconciled,
  recordOfflinePayment,
  reversePayment,
} from "@/lib/services/payments";

import { checkboxValue, successForm, toFormState, type FormState } from "./form-state";
import { resolvePropertyId, writableContextFromSession } from "./helpers";

export async function runBillingAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx, actor } = await writableContextFromSession();
    const propertyId = resolvePropertyId(actor, String(formData.get("propertyId") ?? ""));
    const dryRun = checkboxValue(formData, "dryRun");
    const reference = String(formData.get("reference") ?? "") || undefined;

    const result = await runBillingCycle(ctx, { propertyId, reference, dryRun });

    if (!dryRun) {
      revalidatePath("/app/finance/invoices");
      revalidatePath("/app");
    }

    const summary = `${result.period.label}: ${result.created} invoice${
      result.created === 1 ? "" : "s"
    } ${dryRun ? "would be created" : "created"}, ${result.skipped} already covered, ${formatPaise(
      result.totalPaise,
    )} billed.`;

    return successForm(dryRun ? `Preview — ${summary}` : summary, {
      created: String(result.created),
      skipped: String(result.skipped),
      totalPaise: String(result.totalPaise),
      cycleKey: result.period.cycleKey,
      dryRun: dryRun ? "1" : "0",
      lines: JSON.stringify(result.lines.slice(0, 60)),
    });
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function applyLateFeesAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx, actor } = await writableContextFromSession();
    const propertyId = resolvePropertyId(actor, String(formData.get("propertyId") ?? ""));
    const result = await applyLateFees(ctx, propertyId);
    revalidatePath("/app/finance/invoices");
    return successForm(
      result.applied === 0
        ? "No invoice needed a late fee."
        : `Late fee added to ${result.applied} invoice(s), ${formatPaise(result.totalPaise)} in total.`,
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function createInvoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();

    const lines: { kind: InvoiceLineKind; description: string; amount: string }[] = [];
    for (let index = 0; index < 6; index += 1) {
      const description = String(formData.get(`lineDescription${index}`) ?? "").trim();
      const amount = String(formData.get(`lineAmount${index}`) ?? "").trim();
      if (!description || !amount) continue;
      lines.push({
        kind: String(formData.get(`lineKind${index}`) ?? "other") as InvoiceLineKind,
        description,
        amount,
      });
    }

    if (lines.length === 0) {
      return {
        status: "error",
        message: "Add at least one charge line.",
        fieldErrors: { lineDescription0: "Describe the charge." },
      };
    }

    const invoice = await createAdhocInvoice(ctx, {
      residentId: String(formData.get("residentId") ?? ""),
      dueDate: String(formData.get("dueDate") ?? ""),
      notes: String(formData.get("notes") ?? ""),
      lines,
    });

    revalidatePath("/app/finance/invoices");
    revalidatePath(`/app/residents/${invoice.residentId}`);
    return successForm(`Invoice ${invoice.number} issued for ${formatPaise(invoice.totalPaise)}.`, {
      invoiceId: invoice.id,
    });
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function voidInvoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const invoiceId = String(formData.get("invoiceId") ?? "");
    await voidInvoice(ctx, invoiceId, String(formData.get("reason") ?? ""));
    revalidatePath("/app/finance/invoices");
    revalidatePath(`/app/finance/invoices/${invoiceId}`);
    return successForm("Invoice voided and the charge reversed on the ledger.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function recordPaymentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");

    const result = await recordOfflinePayment(ctx, {
      residentId,
      amount: String(formData.get("amount") ?? ""),
      method: String(formData.get("method") ?? "cash") as PaymentMethod,
      receivedOn: String(formData.get("receivedOn") ?? ""),
      reference: String(formData.get("reference") ?? ""),
      notes: String(formData.get("notes") ?? ""),
      isDeposit: checkboxValue(formData, "isDeposit"),
      invoiceId: String(formData.get("invoiceId") ?? ""),
      idempotencyKey: String(formData.get("idempotencyKey") ?? ""),
    });

    revalidatePath("/app/finance/payments");
    revalidatePath("/app/finance/invoices");
    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/app");

    if (result.duplicate) {
      return successForm(
        `This receipt was already recorded as ${result.payment.receiptNumber ?? "a payment"} — nothing was added twice.`,
      );
    }

    const advance =
      result.advancePaise > 0
        ? ` ${formatPaise(result.advancePaise)} is held as an advance against future invoices.`
        : "";

    return successForm(
      `Receipt ${result.payment.receiptNumber} recorded for ${formatPaise(result.payment.amountPaise)}.${advance}`,
      { paymentId: result.payment.id, receiptNumber: result.payment.receiptNumber ?? "" },
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function reversePaymentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const paymentId = String(formData.get("paymentId") ?? "");
    await reversePayment(ctx, paymentId, String(formData.get("reason") ?? ""));
    revalidatePath("/app/finance/payments");
    revalidatePath("/app/finance/reconciliation");
    return successForm("Payment reversed. The invoices and ledger have been put back.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function reconcilePaymentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    await markPaymentReconciled(
      ctx,
      String(formData.get("paymentId") ?? ""),
      String(formData.get("note") ?? ""),
    );
    revalidatePath("/app/finance/reconciliation");
    revalidatePath("/app/finance/payments");
    return successForm("Matched against the settlement.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function recordExpenseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx, actor } = await writableContextFromSession();
    const propertyId = resolvePropertyId(actor, String(formData.get("propertyId") ?? ""));

    const expense = await recordExpense(ctx, {
      propertyId,
      category: String(formData.get("category") ?? "other") as ExpenseCategory,
      vendor: String(formData.get("vendor") ?? ""),
      amount: String(formData.get("amount") ?? ""),
      spentOn: String(formData.get("spentOn") ?? ""),
      reference: String(formData.get("reference") ?? ""),
      note: String(formData.get("note") ?? ""),
    });

    revalidatePath("/app/finance/expenses");
    revalidatePath("/app/reports");
    return successForm(`${formatPaise(expense.amountPaise)} recorded.`);
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function deleteExpenseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    await deleteExpense(
      ctx,
      String(formData.get("expenseId") ?? ""),
      String(formData.get("reason") ?? ""),
    );
    revalidatePath("/app/finance/expenses");
    return successForm("Expense removed and the reason recorded.");
  } catch (error) {
    return toFormState(error, formData);
  }
}
