"use client";

import { useActionState, useEffect, useState } from "react";

import {
  AmountInput,
  Checkbox,
  FormActions,
  FormAlert,
  FormRow,
  Select,
  SubmitButton,
  TextArea,
  TextInput,
} from "@/components/ui/form";
import { useModal } from "@/components/ui/modal";
import { idleForm } from "@/lib/actions/form-state";
import {
  applyLateFeesAction,
  createInvoiceAction,
  recordExpenseAction,
  recordPaymentAction,
  runBillingAction,
} from "@/lib/actions/finance";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  INVOICE_LINE_KINDS,
  OFFLINE_PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
} from "@/lib/domain/enums";
import { formatPaise, paiseToRupees } from "@/lib/domain/money";

import { FormResult, Hidden } from "./common";

export interface OpenInvoiceOption {
  id: string;
  number: string;
  dueDate: string;
  outstandingPaise: number;
}

export function PaymentForm({
  residentId,
  residentName,
  today,
  openInvoices,
  duesPaise,
  idempotencyKey,
  residentOptions,
}: {
  residentId?: string;
  residentName?: string;
  today: string;
  openInvoices: OpenInvoiceOption[];
  duesPaise: number;
  idempotencyKey: string;
  /** When given, the form asks which resident paid instead of fixing one. */
  residentOptions?: { id: string; name: string; code: string }[];
}) {
  const [state, action] = useActionState(recordPaymentAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 1400);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ residentId, idempotencyKey }} />
      <FormResult state={state} />

      {residentOptions ? (
        <Select
          label="Resident"
          name="residentId"
          required
          defaultValue={state.values?.residentId}
          hint="The receipt settles their oldest open invoice first."
          error={state.fieldErrors?.residentId}
        >
          <option value="">Choose a resident…</option>
          {residentOptions.map((resident) => (
            <option key={resident.id} value={resident.id}>
              {resident.name} · {resident.code}
            </option>
          ))}
        </Select>
      ) : (
        <p className="text-[0.8125rem] text-ink-muted">
          Recording a receipt for <span className="font-medium text-ink">{residentName}</span>.
          {duesPaise > 0
            ? ` ${formatPaise(duesPaise)} is currently outstanding.`
            : " There are no dues outstanding; anything received is held as an advance."}
        </p>
      )}

      <FormRow>
        <AmountInput
          label="Amount received"
          name="amount"
          required
          defaultValue={
            state.values?.amount ?? (duesPaise > 0 ? String(paiseToRupees(duesPaise)) : "")
          }
          error={state.fieldErrors?.amount}
        />
        <Select
          label="Method"
          name="method"
          defaultValue={state.values?.method ?? "upi"}
          error={state.fieldErrors?.method}
        >
          {OFFLINE_PAYMENT_METHODS.map((method) => (
            <option key={method} value={method}>
              {PAYMENT_METHOD_LABELS[method]}
            </option>
          ))}
        </Select>
      </FormRow>

      <FormRow>
        <TextInput
          label="Received on"
          name="receivedOn"
          type="date"
          required
          max={today}
          defaultValue={state.values?.receivedOn ?? today}
          error={state.fieldErrors?.receivedOn}
        />
        <TextInput
          label="Reference"
          name="reference"
          placeholder="UPI reference or cheque number"
          defaultValue={state.values?.reference}
          error={state.fieldErrors?.reference}
        />
      </FormRow>

      {openInvoices.length > 0 ? (
        <Select
          label="Settle this invoice first"
          name="invoiceId"
          defaultValue={state.values?.invoiceId ?? ""}
          hint="Anything left over goes to the next oldest invoice."
        >
          <option value="">Oldest invoice first (recommended)</option>
          {openInvoices.map((invoice) => (
            <option key={invoice.id} value={invoice.id}>
              {invoice.number} · due {invoice.dueDate} · {formatPaise(invoice.outstandingPaise)}
            </option>
          ))}
        </Select>
      ) : null}

      <Checkbox
        name="isDeposit"
        label="This is a security deposit"
        hint="Deposits are held as a refundable liability and are never counted as income."
      />

      <TextArea
        label="Note"
        name="notes"
        rows={2}
        defaultValue={state.values?.notes}
        error={state.fieldErrors?.notes}
      />

      <FormActions>
        <SubmitButton pendingLabel="Recording…">Record receipt</SubmitButton>
      </FormActions>
    </form>
  );
}

export function BillingRunForm({
  propertyId,
  propertyName,
  defaultReference,
  cycleLabel,
}: {
  propertyId: string;
  propertyName: string;
  defaultReference: string;
  cycleLabel: string;
}) {
  const [state, action] = useActionState(runBillingAction, idleForm);
  const lines: { residentName: string; residentCode: string; totalPaise: number; status: string; reason?: string }[] =
    state.result?.lines ? JSON.parse(state.result.lines) : [];

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ propertyId }} />
      <FormResult state={state} />

      <p className="text-[0.8125rem] text-ink-muted">
        {propertyName} bills {cycleLabel.toLowerCase()}. Rent is prorated from each resident&apos;s
        allocation history, the deposit is charged once, and a period that already has an invoice is
        skipped — so running this twice is safe.
      </p>

      <FormRow>
        <TextInput
          label="Any date inside the period"
          name="reference"
          type="date"
          defaultValue={state.values?.reference ?? defaultReference}
          hint="The period containing this date is the one that gets billed."
          error={state.fieldErrors?.reference}
        />
        <div className="flex items-end pb-2">
          <Checkbox
            name="dryRun"
            label="Preview only"
            hint="Shows what would be created without writing anything."
            defaultChecked
          />
        </div>
      </FormRow>

      {lines.length > 0 ? (
        <div className="max-h-60 overflow-y-auto rounded-md border border-line">
          <table className="w-full text-[0.8125rem]">
            <thead className="sticky top-0 bg-surface-subtle">
              <tr>
                <th className="px-3 py-2 text-left font-medium text-ink-muted">Resident</th>
                <th className="px-3 py-2 text-right font-medium text-ink-muted">Amount</th>
                <th className="px-3 py-2 text-left font-medium text-ink-muted">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {lines.map((line) => (
                <tr key={`${line.residentCode}-${line.status}`}>
                  <td className="px-3 py-1.5 text-ink">{line.residentName}</td>
                  <td className="px-3 py-1.5 text-right tabular text-ink">
                    {formatPaise(line.totalPaise)}
                  </td>
                  <td className="px-3 py-1.5 text-ink-muted">
                    {line.status === "created"
                      ? "Invoice"
                      : line.status === "skipped"
                        ? "Already billed"
                        : (line.reason ?? "No charge")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <FormActions>
        <SubmitButton pendingLabel="Running…">Run the cycle</SubmitButton>
      </FormActions>
    </form>
  );
}

export function LateFeeForm({ propertyId, policy }: { propertyId: string; policy: string }) {
  const [state, action] = useActionState(applyLateFeesAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ propertyId }} />
      <FormResult state={state} />
      <p className="text-[0.8125rem] text-ink-muted">
        Adds the late fee to every invoice that is past its due date and has not been charged one
        yet. Current policy: {policy}.
      </p>
      <FormActions>
        <SubmitButton pendingLabel="Applying…">Apply late fees</SubmitButton>
      </FormActions>
    </form>
  );
}

interface LineDraft {
  kind: string;
  description: string;
  amount: string;
}

export function InvoiceForm({
  residents,
  defaultResidentId,
  defaultDueDate,
}: {
  residents: { id: string; name: string; code: string }[];
  defaultResidentId?: string;
  defaultDueDate: string;
}) {
  const [state, action] = useActionState(createInvoiceAction, idleForm);
  const [lines, setLines] = useState<LineDraft[]>([
    { kind: "utility", description: "", amount: "" },
  ]);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 1200);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <FormResult state={state} />

      <Select
        label="Resident"
        name="residentId"
        required
        defaultValue={defaultResidentId ?? state.values?.residentId}
        error={state.fieldErrors?.residentId}
      >
        {residents.map((resident) => (
          <option key={resident.id} value={resident.id}>
            {resident.name} · {resident.code}
          </option>
        ))}
      </Select>

      <TextInput
        label="Due date"
        name="dueDate"
        type="date"
        required
        defaultValue={state.values?.dueDate ?? defaultDueDate}
        error={state.fieldErrors?.dueDate}
      />

      <fieldset className="space-y-3">
        <legend className="text-[0.8125rem] font-medium text-ink">Charges</legend>
        {lines.map((line, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-[9rem_1fr_8rem]">
            <select
              name={`lineKind${index}`}
              defaultValue={line.kind}
              aria-label={`Charge type ${index + 1}`}
              className="rounded-md border border-line-strong bg-surface px-2 py-2 text-[0.8125rem]"
            >
              {INVOICE_LINE_KINDS.filter(
                (kind) => kind !== "opening_balance" && kind !== "late_fee",
              ).map((kind) => (
                <option key={kind} value={kind}>
                  {kind.replace(/_/g, " ")}
                </option>
              ))}
            </select>
            <input
              name={`lineDescription${index}`}
              defaultValue={line.description}
              placeholder="Electricity for October (unit 240)"
              aria-label={`Charge description ${index + 1}`}
              className="rounded-md border border-line-strong bg-surface px-3 py-2 text-[0.8125rem]"
            />
            <input
              name={`lineAmount${index}`}
              defaultValue={line.amount}
              inputMode="decimal"
              placeholder="₹"
              aria-label={`Charge amount ${index + 1}`}
              className="rounded-md border border-line-strong bg-surface px-3 py-2 text-[0.8125rem] tabular"
            />
          </div>
        ))}
        {state.fieldErrors?.lineDescription0 ? (
          <p className="text-[0.8125rem] text-danger">{state.fieldErrors.lineDescription0}</p>
        ) : null}
        {lines.length < 6 ? (
          <button
            type="button"
            onClick={() => setLines((current) => [...current, { kind: "other", description: "", amount: "" }])}
            className="text-[0.8125rem] font-medium text-brand-text hover:underline"
          >
            Add another line
          </button>
        ) : null}
      </fieldset>

      <TextArea
        label="Note on the invoice"
        name="notes"
        rows={2}
        defaultValue={state.values?.notes}
        error={state.fieldErrors?.notes}
      />

      <FormActions>
        <SubmitButton pendingLabel="Issuing…">Issue invoice</SubmitButton>
      </FormActions>
    </form>
  );
}

export function ExpenseForm({
  propertyId,
  propertyName,
  today,
}: {
  propertyId: string;
  propertyName: string;
  today: string;
}) {
  const [state, action] = useActionState(recordExpenseAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 900);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ propertyId }} />
      <FormResult state={state} />

      <FormRow>
        <Select
          label="Category"
          name="category"
          defaultValue={state.values?.category ?? "utilities"}
          error={state.fieldErrors?.category}
        >
          {EXPENSE_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {EXPENSE_CATEGORY_LABELS[category]}
            </option>
          ))}
        </Select>
        <AmountInput
          label="Amount"
          name="amount"
          required
          defaultValue={state.values?.amount}
          error={state.fieldErrors?.amount}
        />
      </FormRow>

      <FormRow>
        <TextInput
          label="Paid to"
          name="vendor"
          placeholder="MSEDCL"
          defaultValue={state.values?.vendor}
          error={state.fieldErrors?.vendor}
        />
        <TextInput
          label="Spent on"
          name="spentOn"
          type="date"
          required
          max={today}
          defaultValue={state.values?.spentOn ?? today}
          error={state.fieldErrors?.spentOn}
        />
      </FormRow>

      <TextInput
        label="Bill reference"
        name="reference"
        defaultValue={state.values?.reference}
        error={state.fieldErrors?.reference}
      />

      <TextArea
        label="Note"
        name="note"
        rows={2}
        defaultValue={state.values?.note}
        error={state.fieldErrors?.note}
      />

      {state.status === "idle" ? (
        <FormAlert tone="info">
          Recorded against {propertyName}. Expenses never touch a resident ledger.
        </FormAlert>
      ) : null}

      <FormActions>
        <SubmitButton pendingLabel="Saving…">Record expense</SubmitButton>
      </FormActions>
    </form>
  );
}
