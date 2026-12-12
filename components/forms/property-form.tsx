"use client";

import { useActionState, useEffect } from "react";

import {
  AmountInput,
  FormActions,
  FormRow,
  Select,
  SubmitButton,
  TextArea,
  TextInput,
} from "@/components/ui/form";
import { useModal } from "@/components/ui/modal";
import { idleForm } from "@/lib/actions/form-state";
import { archivePropertyAction, createPropertyAction, updatePropertyAction } from "@/lib/actions/inventory";
import { BILLING_CYCLES, BILLING_CYCLE_LABELS } from "@/lib/domain/enums";
import { paiseToRupees } from "@/lib/domain/money";

import { FormResult, Hidden } from "./common";

export interface PropertyFormValues {
  id: string;
  name: string;
  code: string;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  billingCycle: string;
  billingAnchorDay: number;
  noticePeriodDays: number;
  graceDays: number;
  lateFeePaise: number;
  lateFeePercentBps: number;
  securityDepositPaise: number;
  amenities: string[];
}

export function PropertyForm({ property }: { property?: PropertyFormValues }) {
  const [state, action] = useActionState(
    property ? updatePropertyAction : createPropertyAction,
    idleForm,
  );
  const modal = useModal();
  const values = state.values ?? {};

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 900);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-5">
      <Hidden values={{ propertyId: property?.id }} />
      <FormResult state={state} />

      <section className="space-y-4">
        <FormRow>
          <TextInput
            label="Property name"
            name="name"
            required
            defaultValue={values.name ?? property?.name}
            error={state.fieldErrors?.name}
          />
          <TextInput
            label="Short code"
            name="code"
            required
            placeholder="SR"
            hint="Used in room numbers and exports."
            defaultValue={values.code ?? property?.code}
            error={state.fieldErrors?.code}
          />
        </FormRow>

        <TextArea
          label="Address"
          name="addressLine"
          rows={2}
          defaultValue={values.addressLine ?? property?.addressLine ?? ""}
          error={state.fieldErrors?.addressLine}
        />

        <FormRow>
          <TextInput
            label="City"
            name="city"
            defaultValue={values.city ?? property?.city ?? ""}
            error={state.fieldErrors?.city}
          />
          <TextInput
            label="State"
            name="state"
            defaultValue={values.state ?? property?.state ?? ""}
            error={state.fieldErrors?.state}
          />
        </FormRow>

        <FormRow>
          <TextInput
            label="PIN code"
            name="pincode"
            inputMode="numeric"
            defaultValue={values.pincode ?? property?.pincode ?? ""}
            error={state.fieldErrors?.pincode}
          />
          <TextInput
            label="Contact phone"
            name="contactPhone"
            type="tel"
            defaultValue={values.contactPhone ?? property?.contactPhone ?? ""}
            error={state.fieldErrors?.contactPhone}
          />
        </FormRow>

        <TextInput
          label="Contact email"
          name="contactEmail"
          type="email"
          hint="Shown on invoices and receipts."
          defaultValue={values.contactEmail ?? property?.contactEmail ?? ""}
          error={state.fieldErrors?.contactEmail}
        />
      </section>

      <section className="space-y-4 border-t border-line pt-5">
        <h3 className="text-[0.8125rem] font-semibold text-ink">Billing and policy</h3>

        <FormRow>
          <Select
            label="Billing cycle"
            name="billingCycle"
            defaultValue={values.billingCycle ?? property?.billingCycle ?? "monthly"}
            error={state.fieldErrors?.billingCycle}
          >
            {BILLING_CYCLES.map((cycle) => (
              <option key={cycle} value={cycle}>
                {BILLING_CYCLE_LABELS[cycle]}
              </option>
            ))}
          </Select>
          <TextInput
            label="Period starts on day"
            name="billingAnchorDay"
            type="number"
            min={1}
            max={28}
            required
            hint="1 means calendar months. Capped at 28 so every month has the day."
            defaultValue={values.billingAnchorDay ?? String(property?.billingAnchorDay ?? 1)}
            error={state.fieldErrors?.billingAnchorDay}
          />
        </FormRow>

        <FormRow>
          <TextInput
            label="Days of grace before an invoice is overdue"
            name="graceDays"
            type="number"
            min={0}
            max={60}
            required
            defaultValue={values.graceDays ?? String(property?.graceDays ?? 5)}
            error={state.fieldErrors?.graceDays}
          />
          <TextInput
            label="Notice period (days)"
            name="noticePeriodDays"
            type="number"
            min={0}
            max={180}
            required
            hint="Used to work out the exit date when notice is given."
            defaultValue={values.noticePeriodDays ?? String(property?.noticePeriodDays ?? 30)}
            error={state.fieldErrors?.noticePeriodDays}
          />
        </FormRow>

        <FormRow>
          <AmountInput
            label="Flat late fee"
            name="lateFee"
            hint="Charged once per overdue invoice."
            defaultValue={
              values.lateFee ?? (property ? String(paiseToRupees(property.lateFeePaise)) : "0")
            }
            error={state.fieldErrors?.lateFeePaise}
          />
          <TextInput
            label="Late fee percentage (basis points)"
            name="lateFeePercentBps"
            type="number"
            min={0}
            max={2000}
            hint="200 bps = 2% of the outstanding amount."
            defaultValue={values.lateFeePercentBps ?? String(property?.lateFeePercentBps ?? 0)}
            error={state.fieldErrors?.lateFeePercentBps}
          />
        </FormRow>

        <AmountInput
          label="Default security deposit"
          name="securityDeposit"
          hint="Suggested when a new resident is added; it can be changed per resident."
          defaultValue={
            values.securityDeposit ??
            (property ? String(paiseToRupees(property.securityDepositPaise)) : "")
          }
          error={state.fieldErrors?.securityDepositPaise}
        />

        <TextInput
          label="Amenities"
          name="amenities"
          placeholder="Wi-Fi, Laundry, Mess"
          hint="Comma separated."
          defaultValue={values.amenities ?? property?.amenities.join(", ") ?? ""}
        />
      </section>

      <FormActions>
        <SubmitButton pendingLabel="Saving…">
          {property ? "Save property" : "Add property"}
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function ArchivePropertyForm({
  propertyId,
  archived,
}: {
  propertyId: string;
  archived: boolean;
}) {
  const [state, action] = useActionState(archivePropertyAction, idleForm);

  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ propertyId, restore: archived ? "on" : undefined }} />
      <FormResult state={state} />
      <p className="text-[0.8125rem] text-ink-muted">
        {archived
          ? "Restoring brings the property back into the switcher and counts towards your plan again."
          : "Archiving keeps every record and its history but takes the property out of day-to-day views. It is refused while residents are still allocated."}
      </p>
      {!archived ? (
        <TextArea
          label="Reason"
          name="reason"
          rows={2}
          defaultValue={state.values?.reason}
          error={state.fieldErrors?.reason}
        />
      ) : null}
      <FormActions>
        <SubmitButton variant={archived ? "primary" : "danger"} pendingLabel="Saving…">
          {archived ? "Restore property" : "Archive property"}
        </SubmitButton>
      </FormActions>
    </form>
  );
}
