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
  acceptAgreementAction,
  createResidentAction,
  invitePortalAction,
  rejectResidentAction,
  setVerificationAction,
  updateResidentAction,
  uploadDocumentAction,
  verifyDocumentAction,
} from "@/lib/actions/residents";
import {
  BILLING_CYCLES,
  BILLING_CYCLE_LABELS,
  DOCUMENT_KINDS,
  DOCUMENT_KIND_LABELS,
} from "@/lib/domain/enums";
import { paiseToRupees } from "@/lib/domain/money";

import { FormResult, Hidden, OneTimeSecret } from "./common";

export interface ResidentFormValues {
  id?: string;
  name: string;
  phone: string;
  email: string | null;
  gender: string | null;
  dateOfBirth: string | null;
  permanentAddress: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelation: string | null;
  rentPaise: number;
  depositPaise: number;
  billingCycle: string;
  joinedAt: string | null;
}

export function ResidentForm({
  propertyId,
  propertyName,
  defaultRentPaise,
  defaultDepositPaise,
  resident,
}: {
  propertyId: string;
  propertyName: string;
  defaultRentPaise?: number;
  defaultDepositPaise?: number;
  resident?: ResidentFormValues;
}) {
  const [state, action] = useActionState(
    resident?.id ? updateResidentAction : createResidentAction,
    idleForm,
  );
  const values = state.values ?? {};
  const duplicateBlocked = state.status === "error" && /already has a record/.test(state.message ?? "");

  return (
    <form action={action} className="space-y-5">
      <Hidden values={{ propertyId, residentId: resident?.id }} />
      <FormResult state={state} />

      {duplicateBlocked ? (
        <FormAlert tone="warning" title="Possible duplicate">
          <p>
            Open the existing record if this is the same person. If it really is someone else, tick
            the box below and save again — both records will be kept and the choice is on the audit
            trail.
          </p>
          <label className="mt-2 flex items-center gap-2 text-[0.8125rem] font-medium">
            <input
              type="checkbox"
              name="allowDuplicate"
              value="on"
              className="h-4 w-4 rounded border-line-strong accent-[var(--brand)]"
            />
            This is a different person — create a second record
          </label>
        </FormAlert>
      ) : null}

      <section className="space-y-4">
        <h3 className="text-[0.8125rem] font-semibold text-ink">Who is moving in</h3>
        <FormRow>
          <TextInput
            label="Full name"
            name="name"
            required
            autoComplete="name"
            defaultValue={values.name ?? resident?.name}
            error={state.fieldErrors?.name}
          />
          <TextInput
            label="Mobile number"
            name="phone"
            type="tel"
            required
            placeholder="98765 43210"
            defaultValue={values.phone ?? resident?.phone}
            error={state.fieldErrors?.phone}
          />
        </FormRow>
        <FormRow>
          <TextInput
            label="Email"
            name="email"
            type="email"
            hint="Needed to send portal access later."
            defaultValue={values.email ?? resident?.email ?? ""}
            error={state.fieldErrors?.email}
          />
          <TextInput
            label="Gender"
            name="gender"
            defaultValue={values.gender ?? resident?.gender ?? ""}
            error={state.fieldErrors?.gender}
          />
        </FormRow>
        <FormRow>
          <TextInput
            label="Date of birth"
            name="dateOfBirth"
            type="date"
            defaultValue={values.dateOfBirth ?? resident?.dateOfBirth ?? ""}
            error={state.fieldErrors?.dateOfBirth}
          />
          <TextInput
            label="Moving in on"
            name="joinedAt"
            type="date"
            hint="Billing starts from the check-in date, not this one."
            defaultValue={values.joinedAt ?? resident?.joinedAt ?? ""}
            error={state.fieldErrors?.joinedAt}
          />
        </FormRow>
        <TextArea
          label="Permanent address"
          name="permanentAddress"
          rows={2}
          defaultValue={values.permanentAddress ?? resident?.permanentAddress ?? ""}
          error={state.fieldErrors?.permanentAddress}
        />
      </section>

      <section className="space-y-4 border-t border-line pt-5">
        <h3 className="text-[0.8125rem] font-semibold text-ink">Emergency contact</h3>
        <FormRow>
          <TextInput
            label="Name"
            name="emergencyContactName"
            defaultValue={values.emergencyContactName ?? resident?.emergencyContactName ?? ""}
            error={state.fieldErrors?.emergencyContactName}
          />
          <TextInput
            label="Phone"
            name="emergencyContactPhone"
            type="tel"
            defaultValue={values.emergencyContactPhone ?? resident?.emergencyContactPhone ?? ""}
            error={state.fieldErrors?.emergencyContactPhone}
          />
        </FormRow>
        <TextInput
          label="Relationship"
          name="emergencyContactRelation"
          placeholder="Father, guardian, spouse…"
          defaultValue={values.emergencyContactRelation ?? resident?.emergencyContactRelation ?? ""}
          error={state.fieldErrors?.emergencyContactRelation}
        />
      </section>

      <section className="space-y-4 border-t border-line pt-5">
        <h3 className="text-[0.8125rem] font-semibold text-ink">Money</h3>
        <FormRow>
          <AmountInput
            label="Monthly rent"
            name="rent"
            required
            defaultValue={
              values.rent ??
              (resident
                ? String(paiseToRupees(resident.rentPaise))
                : defaultRentPaise
                  ? String(paiseToRupees(defaultRentPaise))
                  : "")
            }
            error={state.fieldErrors?.rentPaise}
          />
          <AmountInput
            label="Security deposit"
            name="deposit"
            hint="Charged once on the first invoice and held as a refundable liability."
            defaultValue={
              values.deposit ??
              (resident
                ? String(paiseToRupees(resident.depositPaise))
                : defaultDepositPaise
                  ? String(paiseToRupees(defaultDepositPaise))
                  : "")
            }
            error={state.fieldErrors?.depositPaise}
          />
        </FormRow>
        <Select
          label="Billing cycle"
          name="billingCycle"
          defaultValue={values.billingCycle ?? resident?.billingCycle ?? "monthly"}
          error={state.fieldErrors?.billingCycle}
        >
          {BILLING_CYCLES.map((cycle) => (
            <option key={cycle} value={cycle}>
              {BILLING_CYCLE_LABELS[cycle]}
            </option>
          ))}
        </Select>

        {!resident?.id ? (
          <FormRow>
            <AmountInput
              label="Opening balance"
              name="openingBalance"
              hint="Dues carried over from your old register. Leave blank if there are none."
              defaultValue={values.openingBalance}
              error={state.fieldErrors?.openingBalancePaise}
            />
            <TextInput
              label="Where the balance came from"
              name="openingBalanceNote"
              placeholder="April register, page 12"
              defaultValue={values.openingBalanceNote}
              error={state.fieldErrors?.openingBalanceNote}
            />
          </FormRow>
        ) : null}
      </section>

      <FormActions>
        <p className="mr-auto text-[0.75rem] text-ink-subtle">
          Property: <span className="font-medium text-ink-muted">{propertyName}</span>
        </p>
        <SubmitButton pendingLabel="Saving…">
          {resident?.id ? "Save changes" : "Create resident"}
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function VerificationForm({
  residentId,
  current,
  note,
}: {
  residentId: string;
  current: string;
  note: string | null;
}) {
  const [state, action] = useActionState(setVerificationAction, idleForm);
  const [status, setStatus] = useState(current === "pending" ? "verified" : current);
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

      <Select
        label="Outcome"
        name="status"
        value={status}
        onChange={(event) => setStatus(event.target.value)}
        error={state.fieldErrors?.status}
      >
        <option value="verified">Verified</option>
        <option value="pending">Back to pending</option>
        <option value="failed">Failed — needs another attempt</option>
        <option value="not_required">Not required</option>
      </Select>

      <TextArea
        label="Note"
        name="note"
        rows={3}
        required={status === "failed"}
        hint={
          status === "failed"
            ? "Say what was wrong so the resident can send the right document."
            : "Optional."
        }
        defaultValue={state.values?.note ?? note ?? ""}
        error={state.fieldErrors?.note}
      />

      <FormActions>
        <SubmitButton pendingLabel="Saving…">Record outcome</SubmitButton>
      </FormActions>
    </form>
  );
}

export function DocumentUploadForm({ residentId }: { residentId: string }) {
  const [state, action] = useActionState(uploadDocumentAction, idleForm);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ residentId }} />
      <FormResult state={state} />

      <Select label="Document type" name="kind" error={state.fieldErrors?.kind}>
        {DOCUMENT_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {DOCUMENT_KIND_LABELS[kind]}
          </option>
        ))}
      </Select>

      <div className="space-y-1.5">
        <label htmlFor="document-file" className="block text-[0.8125rem] font-medium text-ink">
          File
        </label>
        <input
          id="document-file"
          type="file"
          name="file"
          required
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-surface-muted file:px-2.5 file:py-1 file:text-[0.8125rem] file:text-ink"
        />
        <p className="text-[0.8125rem] text-ink-muted">
          JPG, PNG, WebP or PDF, up to 2 MB. Documents are private to authorised staff and the
          resident, and every view is recorded.
        </p>
        {state.fieldErrors?.file ? (
          <p className="text-[0.8125rem] text-danger">{state.fieldErrors.file}</p>
        ) : null}
      </div>

      <FormActions>
        <SubmitButton pendingLabel="Uploading…">Upload</SubmitButton>
      </FormActions>
    </form>
  );
}

export function DocumentVerifyForm({
  documentId,
  residentId,
  status,
}: {
  documentId: string;
  residentId: string;
  status: string;
}) {
  const [state, action] = useActionState(verifyDocumentAction, idleForm);
  return (
    <form action={action} className="flex items-center gap-2">
      <Hidden values={{ documentId, residentId }} />
      <select
        name="status"
        defaultValue={status === "pending" ? "verified" : status}
        aria-label="Document outcome"
        className="rounded-md border border-line bg-surface px-2 py-1 text-[0.75rem] text-ink"
      >
        <option value="verified">Verified</option>
        <option value="failed">Rejected</option>
        <option value="pending">Pending</option>
      </select>
      <SubmitButton size="sm" variant="secondary" pendingLabel="Saving…">
        Save
      </SubmitButton>
      {state.status === "error" ? (
        <span className="text-[0.75rem] text-danger">{state.message}</span>
      ) : null}
    </form>
  );
}

export function PortalInviteForm({
  residentId,
  email,
}: {
  residentId: string;
  email: string | null;
}) {
  const [state, action] = useActionState(invitePortalAction, idleForm);

  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ residentId }} />
      <FormResult state={state} />
      <OneTimeSecret state={state} />
      <p className="text-[0.8125rem] text-ink-muted">
        {email
          ? `An account will be created for ${email} so they can see their own room, dues, receipts and complaints.`
          : "Add an email address to this resident first."}
      </p>
      <FormActions>
        <SubmitButton pendingLabel="Creating…" disabled={!email}>
          Send portal access
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function RejectResidentForm({ residentId }: { residentId: string }) {
  const [state, action] = useActionState(rejectResidentAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ residentId }} />
      <FormResult state={state} />
      <TextArea
        label="Reason for rejection"
        name="reason"
        required
        rows={3}
        hint="Kept on the record; the application is not deleted."
        defaultValue={state.values?.reason}
        error={state.fieldErrors?.reason}
      />
      <FormActions>
        <SubmitButton variant="danger" pendingLabel="Saving…">
          Reject application
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function AgreementForm({ residentId }: { residentId: string }) {
  const [state, action] = useActionState(acceptAgreementAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ residentId }} />
      <FormResult state={state} />
      <Checkbox
        name="confirm"
        required
        label="I have read and accept the house rules and the accommodation agreement"
        hint="The date and time of your acceptance is recorded."
      />
      <FormActions>
        <SubmitButton pendingLabel="Recording…">Accept agreement</SubmitButton>
      </FormActions>
    </form>
  );
}
