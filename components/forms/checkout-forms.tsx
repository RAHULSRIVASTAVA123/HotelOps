"use client";

import { useActionState, useEffect, useState } from "react";

import {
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
  approveSettlementAction,
  cancelNoticeAction,
  completeCheckoutAction,
  disputeSettlementAction,
  giveNoticeAction,
  recordInspectionAction,
} from "@/lib/actions/operations";
import { OFFLINE_PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";

import { FormResult, Hidden } from "./common";

export function NoticeForm({ residentId, today }: { residentId: string; today: string }) {
  const [state, action] = useActionState(giveNoticeAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 1400);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ residentId }} />
      <FormResult state={state} />

      <p className="text-[0.8125rem] text-ink-muted">
        The date asked for is kept exactly as given. If it is shorter than the property&apos;s
        notice period, the policy date becomes the exit date and the shortfall stays visible on the
        record.
      </p>

      <TextInput
        label="Intended exit date"
        name="requestedExitDate"
        type="date"
        required
        min={today}
        defaultValue={state.values?.requestedExitDate}
        error={state.fieldErrors?.requestedExitDate}
      />

      <TextArea
        label="Reason"
        name="reason"
        rows={2}
        placeholder="Moving closer to work"
        defaultValue={state.values?.reason}
        error={state.fieldErrors?.reason}
      />

      <FormActions>
        <SubmitButton pendingLabel="Recording…">Record notice</SubmitButton>
      </FormActions>
    </form>
  );
}

export function CancelNoticeForm({ checkoutId }: { checkoutId: string }) {
  const [state, action] = useActionState(cancelNoticeAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ checkoutId }} />
      <FormResult state={state} />
      <TextArea
        label="Reason"
        name="reason"
        required
        rows={2}
        hint="The original notice is kept; this records that it was withdrawn."
        defaultValue={state.values?.reason}
        error={state.fieldErrors?.reason}
      />
      <FormActions>
        <SubmitButton variant="secondary" pendingLabel="Cancelling…">
          Cancel the notice
        </SubmitButton>
      </FormActions>
    </form>
  );
}

interface DeductionDraft {
  reason: string;
  amount: string;
}

export function InspectionForm({
  checkoutId,
  existing,
  note,
}: {
  checkoutId: string;
  existing: { reason: string; amountPaise: number }[];
  note: string | null;
}) {
  const [state, action] = useActionState(recordInspectionAction, idleForm);
  const [rows, setRows] = useState<DeductionDraft[]>(
    existing.length > 0
      ? existing.map((row) => ({ reason: row.reason, amount: String(row.amountPaise / 100) }))
      : [{ reason: "", amount: "" }],
  );

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ checkoutId }} />
      <FormResult state={state} />

      <TextArea
        label="What the inspection found"
        name="note"
        required
        rows={3}
        placeholder="Room checked with the resident present. Walls fine; one window mesh torn."
        defaultValue={state.values?.note ?? note ?? ""}
        error={state.fieldErrors?.note}
      />

      <fieldset className="space-y-2">
        <legend className="text-[0.8125rem] font-medium text-ink">
          Deductions claimed against the deposit
        </legend>
        <p className="text-[0.8125rem] text-ink-muted">
          Itemise each one. A resident can question a list; they cannot question a lump sum.
        </p>
        {rows.map((row, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-[1fr_8rem]">
            <input
              name={`deductionReason${index}`}
              defaultValue={row.reason}
              placeholder="Torn window mesh replacement"
              aria-label={`Deduction ${index + 1} reason`}
              className="rounded-md border border-line-strong bg-surface px-3 py-2 text-[0.8125rem]"
            />
            <input
              name={`deductionAmount${index}`}
              defaultValue={row.amount}
              inputMode="decimal"
              placeholder="₹"
              aria-label={`Deduction ${index + 1} amount`}
              className="rounded-md border border-line-strong bg-surface px-3 py-2 text-[0.8125rem] tabular"
            />
          </div>
        ))}
        {rows.length < 8 ? (
          <button
            type="button"
            onClick={() => setRows((current) => [...current, { reason: "", amount: "" }])}
            className="text-[0.8125rem] font-medium text-brand-text hover:underline"
          >
            Add another deduction
          </button>
        ) : null}
      </fieldset>

      <FormActions>
        <SubmitButton pendingLabel="Saving…">Save inspection</SubmitButton>
      </FormActions>
    </form>
  );
}

export function DisputeForm({ checkoutId }: { checkoutId: string }) {
  const [state, action] = useActionState(disputeSettlementAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ checkoutId }} />
      <FormResult state={state} />
      <TextArea
        label="What is disputed"
        name="note"
        required
        rows={3}
        defaultValue={state.values?.note}
        error={state.fieldErrors?.note}
      />
      <FormActions>
        <SubmitButton variant="secondary" pendingLabel="Saving…">
          Raise a dispute
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function ApproveSettlementForm({
  checkoutId,
  depositPaise,
  duesPaise,
  advanceCreditPaise,
  deductionsPaise,
  refundablePaise,
  payablePaise,
}: {
  checkoutId: string;
  depositPaise: number;
  duesPaise: number;
  advanceCreditPaise: number;
  deductionsPaise: number;
  refundablePaise: number;
  payablePaise: number;
}) {
  const [state, action] = useActionState(approveSettlementAction, idleForm);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ checkoutId }} />
      <FormResult state={state} />

      <dl className="space-y-1.5 rounded-md border border-line bg-surface-subtle px-3 py-2.5 text-[0.8125rem]">
        <div className="flex justify-between">
          <dt className="text-ink-muted">Deposit held</dt>
          <dd className="tabular text-ink">{formatPaise(depositPaise)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-ink-muted">Outstanding dues</dt>
          <dd className="tabular text-ink">− {formatPaise(duesPaise)}</dd>
        </div>
        {advanceCreditPaise > 0 ? (
          <div className="flex justify-between">
            <dt className="text-ink-muted">Advance credit to return</dt>
            <dd className="tabular text-ink">{formatPaise(advanceCreditPaise)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between">
          <dt className="text-ink-muted">Deductions claimed</dt>
          <dd className="tabular text-ink">− {formatPaise(deductionsPaise)}</dd>
        </div>
        <div className="flex justify-between border-t border-line pt-1.5 font-semibold">
          <dt className="text-ink">{payablePaise > 0 ? "Still owed by resident" : "Refundable"}</dt>
          <dd className="tabular text-ink">
            {formatPaise(payablePaise > 0 ? payablePaise : refundablePaise)}
          </dd>
        </div>
      </dl>

      <FormAlert tone="info">
        Deductions are covered by the deposit liability. Any remaining advance credit is returned
        separately. The figures stop moving after approval.
      </FormAlert>

      <TextArea
        label="Approval note"
        name="note"
        rows={2}
        defaultValue={state.values?.note}
        error={state.fieldErrors?.note}
      />

      <FormActions>
        <SubmitButton pendingLabel="Approving…">Approve settlement</SubmitButton>
      </FormActions>
    </form>
  );
}

export function CompleteCheckoutForm({
  checkoutId,
  refundPaise,
  idempotencyKey,
}: {
  checkoutId: string;
  refundPaise: number;
  idempotencyKey: string;
}) {
  const [state, action] = useActionState(completeCheckoutAction, idleForm);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ checkoutId, idempotencyKey }} />
      <FormResult state={state} />

      <p className="text-[0.8125rem] text-ink-muted">
        {refundPaise > 0
          ? `${formatPaise(refundPaise)} will be recorded as refunded. A settlement can only be refunded once, so a repeated submission is safe.`
          : "Nothing is refundable on this settlement. Completing it releases the bed."}
      </p>

      <FormRow>
        <Select
          label="Refund method"
          name="method"
          defaultValue={state.values?.method ?? "bank_transfer"}
          error={state.fieldErrors?.method}
        >
          {OFFLINE_PAYMENT_METHODS.map((method) => (
            <option key={method} value={method}>
              {PAYMENT_METHOD_LABELS[method]}
            </option>
          ))}
        </Select>
        <TextInput
          label="Reference"
          name="reference"
          placeholder="UTR or cheque number"
          defaultValue={state.values?.reference}
          error={state.fieldErrors?.reference}
        />
      </FormRow>

      <Checkbox
        name="exitConfirmed"
        label="The resident has physically left and the keys are back"
        hint="Occupancy follows the physical exit, not the paperwork."
      />

      <FormActions>
        <SubmitButton pendingLabel="Completing…">Complete checkout</SubmitButton>
      </FormActions>
    </form>
  );
}
