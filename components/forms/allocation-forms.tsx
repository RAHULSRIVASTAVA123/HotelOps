"use client";

import { useActionState, useEffect } from "react";

import {
  AmountInput,
  Checkbox,
  FormActions,
  FormRow,
  Select,
  SubmitButton,
  TextArea,
  TextInput,
} from "@/components/ui/form";
import { useModal } from "@/components/ui/modal";
import { idleForm } from "@/lib/actions/form-state";
import {
  cancelAllocationAction,
  checkInAction,
  reserveBedAction,
  transferAction,
} from "@/lib/actions/residents";
import { formatPaise, paiseToRupees } from "@/lib/domain/money";

import { FormResult, Hidden } from "./common";

export interface BedOption {
  bedId: string;
  roomCode: string;
  label: string;
  floor: number;
  roomType: string;
  rentPaise: number;
}

function BedSelect({
  beds,
  name = "bedId",
  error,
}: {
  beds: BedOption[];
  name?: string;
  error?: string;
}) {
  return (
    <Select
      label="Bed"
      name={name}
      required
      error={error}
      hint={
        beds.length === 0
          ? "No sellable beds at this property right now. Free a bed from the occupancy board first."
          : `${beds.length} bed(s) available`
      }
    >
      {beds.map((bed) => (
        <option key={bed.bedId} value={bed.bedId}>
          {bed.roomCode}-{bed.label} · floor {bed.floor} · {bed.roomType} ·{" "}
          {formatPaise(bed.rentPaise)}
        </option>
      ))}
    </Select>
  );
}

export function ReserveBedForm({
  residentId,
  beds,
  defaultRentPaise,
  today,
}: {
  residentId: string;
  beds: BedOption[];
  defaultRentPaise: number;
  today: string;
}) {
  const [state, action] = useActionState(reserveBedAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 800);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ residentId }} />
      <FormResult state={state} />

      <BedSelect beds={beds} error={state.fieldErrors?.bedId} />

      <FormRow>
        <TextInput
          label="Stay starts on"
          name="startDate"
          type="date"
          required
          defaultValue={state.values?.startDate ?? today}
          error={state.fieldErrors?.startDate}
        />
        <Select
          label="Hold the bed for"
          name="holdHours"
          defaultValue={state.values?.holdHours ?? "48"}
          hint="An expired hold releases the bed automatically."
          error={state.fieldErrors?.holdHours}
        >
          <option value="24">24 hours</option>
          <option value="48">48 hours</option>
          <option value="72">3 days</option>
          <option value="168">7 days</option>
          <option value="0">No expiry</option>
        </Select>
      </FormRow>

      <AmountInput
        label="Rent for this bed"
        name="rent"
        hint="Leave blank to use the bed or room rate."
        defaultValue={state.values?.rent ?? String(paiseToRupees(defaultRentPaise))}
        error={state.fieldErrors?.rentPaise}
      />

      <TextInput
        label="Note"
        name="reason"
        placeholder="Preferred the ground floor"
        defaultValue={state.values?.reason}
        error={state.fieldErrors?.reason}
      />

      <FormActions>
        <SubmitButton pendingLabel="Reserving…" disabled={beds.length === 0}>
          Reserve bed
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function CheckInForm({
  residentId,
  today,
  bedLabel,
}: {
  residentId: string;
  today: string;
  bedLabel: string;
}) {
  const [state, action] = useActionState(checkInAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 900);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ residentId }} />
      <FormResult state={state} />

      <p className="text-[0.8125rem] text-ink-muted">
        Confirming arrival for bed <span className="font-medium text-ink">{bedLabel}</span>. Rent is
        charged from the effective date, and running this twice changes nothing the second time.
      </p>

      <TextInput
        label="Effective from"
        name="effectiveDate"
        type="date"
        required
        defaultValue={state.values?.effectiveDate ?? today}
        error={state.fieldErrors?.effectiveDate}
      />

      <Checkbox name="keysIssued" label="Keys and access card handed over" defaultChecked />
      <Checkbox
        name="rulesAcknowledged"
        label="House rules explained and acknowledged"
        hint="Required before check-in."
      />

      <TextArea
        label="Note"
        name="note"
        rows={2}
        placeholder="Anything recorded at handover"
        defaultValue={state.values?.note}
        error={state.fieldErrors?.note}
      />

      <FormActions>
        <SubmitButton pendingLabel="Checking in…">Confirm check-in</SubmitButton>
      </FormActions>
    </form>
  );
}

export function TransferForm({
  residentId,
  beds,
  today,
  currentBed,
}: {
  residentId: string;
  beds: BedOption[];
  today: string;
  currentBed: string;
}) {
  const [state, action] = useActionState(transferAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 900);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ residentId }} />
      <FormResult state={state} />

      <p className="text-[0.8125rem] text-ink-muted">
        Moving out of <span className="font-medium text-ink">{currentBed}</span>. The old stay is
        closed the day before the effective date and the next invoice prorates both rooms, so
        nothing is charged twice.
      </p>

      <BedSelect beds={beds} name="toBedId" error={state.fieldErrors?.toBedId} />

      <FormRow>
        <TextInput
          label="Effective from"
          name="effectiveDate"
          type="date"
          required
          defaultValue={state.values?.effectiveDate ?? today}
          error={state.fieldErrors?.effectiveDate}
        />
        <AmountInput
          label="New rent"
          name="rent"
          hint="Leave blank to use the new room's rate."
          defaultValue={state.values?.rent}
          error={state.fieldErrors?.rentPaise}
        />
      </FormRow>

      <TextArea
        label="Reason for the transfer"
        name="reason"
        required
        rows={2}
        defaultValue={state.values?.reason}
        error={state.fieldErrors?.reason}
      />

      <FormActions>
        <SubmitButton pendingLabel="Transferring…" disabled={beds.length === 0}>
          Transfer resident
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function CancelHoldForm({
  residentId,
  allocationId,
}: {
  residentId: string;
  allocationId: string;
}) {
  const [state, action] = useActionState(cancelAllocationAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ residentId, allocationId }} />
      <FormResult state={state} />
      <TextArea
        label="Reason"
        name="reason"
        required
        rows={2}
        hint="The bed becomes sellable again and the reason stays on the resident's timeline."
        defaultValue={state.values?.reason}
        error={state.fieldErrors?.reason}
      />
      <FormActions>
        <SubmitButton variant="danger" pendingLabel="Releasing…">
          Release the hold
        </SubmitButton>
      </FormActions>
    </form>
  );
}
