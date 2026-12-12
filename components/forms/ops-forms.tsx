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
  applyImportAction,
  assignTicketAction,
  createAnnouncementAction,
  createSupportCaseAction,
  createTicketAction,
  discardImportAction,
  inviteStaffAction,
  replySupportCaseAction,
  sendDuesRemindersAction,
  setSupportStatusAction,
  stageImportAction,
  updateTicketAction,
} from "@/lib/actions/operations";
import { changePlanAction } from "@/lib/actions/operations";
import {
  ANNOUNCEMENT_AUDIENCES,
} from "@/lib/services/notifications";
import {
  INVITABLE_ROLES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_CHANNEL_LABELS,
  ROLE_LABELS,
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABELS,
} from "@/lib/domain/enums";

import { FormResult, Hidden, OneTimeSecret } from "./common";

/* ------------------------------------------------------------------ *
 * Maintenance
 * ------------------------------------------------------------------ */

export function TicketForm({
  propertyId,
  residents,
  rooms,
  fixedResidentId,
}: {
  propertyId: string;
  residents?: { id: string; name: string; code: string }[];
  rooms?: { id: string; code: string }[];
  fixedResidentId?: string;
}) {
  const [state, action] = useActionState(createTicketAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 1000);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ propertyId, residentId: fixedResidentId }} />
      <FormResult state={state} />

      <FormRow>
        <Select
          label="Category"
          name="category"
          defaultValue={state.values?.category ?? "electrical"}
          error={state.fieldErrors?.category}
        >
          {TICKET_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {TICKET_CATEGORY_LABELS[category]}
            </option>
          ))}
        </Select>
        <Select
          label="Priority"
          name="priority"
          defaultValue={state.values?.priority ?? "normal"}
          hint="Emergency sets a two-hour response target and is shown first everywhere."
          error={state.fieldErrors?.priority}
        >
          {TICKET_PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {TICKET_PRIORITY_LABELS[priority]}
            </option>
          ))}
        </Select>
      </FormRow>

      {residents ? (
        <Select
          label="Resident"
          name="residentId"
          defaultValue={state.values?.residentId ?? ""}
          hint="Leave blank for a common area."
        >
          <option value="">Common area / not resident-specific</option>
          {residents.map((resident) => (
            <option key={resident.id} value={resident.id}>
              {resident.name} · {resident.code}
            </option>
          ))}
        </Select>
      ) : null}

      {rooms ? (
        <Select label="Room" name="roomId" defaultValue={state.values?.roomId ?? ""}>
          <option value="">Not a specific room</option>
          {rooms.map((room) => (
            <option key={room.id} value={room.id}>
              Room {room.code}
            </option>
          ))}
        </Select>
      ) : null}

      <TextInput
        label="Title"
        name="title"
        required
        placeholder="Bathroom tap leaking"
        defaultValue={state.values?.title}
        error={state.fieldErrors?.title}
      />

      <TextArea
        label="What is wrong"
        name="description"
        required
        rows={4}
        placeholder="Where it is, when it started, and anything already tried."
        defaultValue={state.values?.description}
        error={state.fieldErrors?.description}
      />

      <FormActions>
        <SubmitButton pendingLabel="Raising…">Raise the issue</SubmitButton>
      </FormActions>
    </form>
  );
}

export function AssignTicketForm({
  ticketId,
  staff,
  currentAssignee,
  currentPriority,
}: {
  ticketId: string;
  staff: { userId: string; name: string; role: string }[];
  currentAssignee: string | null;
  currentPriority: string;
}) {
  const [state, action] = useActionState(assignTicketAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 800);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ ticketId }} />
      <FormResult state={state} />

      <Select
        label="Responsible person"
        name="assignedTo"
        defaultValue={currentAssignee ?? ""}
        error={state.fieldErrors?.assignedTo}
      >
        <option value="">Nobody yet</option>
        {staff.map((person) => (
          <option key={person.userId} value={person.userId}>
            {person.name} · {ROLE_LABELS[person.role as keyof typeof ROLE_LABELS] ?? person.role}
          </option>
        ))}
      </Select>

      <FormRow>
        <TextInput
          label="Team"
          name="assignedTeam"
          placeholder="Maintenance"
          defaultValue={state.values?.assignedTeam}
          error={state.fieldErrors?.assignedTeam}
        />
        <Select label="Priority" name="priority" defaultValue={currentPriority}>
          {TICKET_PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {TICKET_PRIORITY_LABELS[priority]}
            </option>
          ))}
        </Select>
      </FormRow>

      <TextArea
        label="Note"
        name="note"
        rows={2}
        defaultValue={state.values?.note}
        error={state.fieldErrors?.note}
      />

      <FormActions>
        <SubmitButton pendingLabel="Assigning…">Assign</SubmitButton>
      </FormActions>
    </form>
  );
}

export function TicketStatusForm({
  ticketId,
  status,
  options,
  label,
  variant = "primary",
}: {
  ticketId: string;
  status: "in_progress" | "resolved" | "closed" | "reopened";
  options?: { value: string; label: string }[];
  label: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  const [state, action] = useActionState(updateTicketAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 800);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  const needsNote = status === "resolved" || status === "reopened";

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ ticketId }} />
      <FormResult state={state} />

      {options ? (
        <Select label="New status" name="status" defaultValue={status}>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      ) : (
        <input type="hidden" name="status" value={status} />
      )}

      <TextArea
        label={status === "resolved" ? "What was done" : status === "reopened" ? "Why it is being reopened" : "Note"}
        name="note"
        rows={3}
        required={needsNote}
        hint={
          status === "resolved"
            ? "The resident sees this, and it stays on the record if the issue comes back."
            : undefined
        }
        defaultValue={state.values?.note}
        error={state.fieldErrors?.note}
      />

      <FormActions>
        <SubmitButton variant={variant} pendingLabel="Saving…">
          {label}
        </SubmitButton>
      </FormActions>
    </form>
  );
}

/* ------------------------------------------------------------------ *
 * Announcements
 * ------------------------------------------------------------------ */

export function AnnouncementForm({
  propertyId,
  propertyName,
}: {
  propertyId: string;
  propertyName: string;
}) {
  const [state, action] = useActionState(createAnnouncementAction, idleForm);
  const [scheduled, setScheduled] = useState(false);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 1200);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ propertyId }} />
      <FormResult state={state} />

      <TextInput
        label="Title"
        name="title"
        required
        placeholder="Water tank cleaning on Sunday"
        defaultValue={state.values?.title}
        error={state.fieldErrors?.title}
      />

      <TextArea
        label="Message"
        name="body"
        required
        rows={5}
        placeholder="What is happening, when, and what people need to do."
        defaultValue={state.values?.body}
        error={state.fieldErrors?.body}
      />

      <fieldset className="space-y-2">
        <legend className="text-[0.8125rem] font-medium text-ink">Who receives it</legend>
        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {ANNOUNCEMENT_AUDIENCES.map((option) => (
            <label key={option.value} className="flex items-center gap-2 text-[0.8125rem] text-ink-muted">
              <input
                type="checkbox"
                name="audience"
                value={option.value}
                defaultChecked={option.value === "resident"}
                className="h-4 w-4 rounded border-line-strong accent-[var(--brand)]"
              />
              {option.label}
            </label>
          ))}
        </div>
        {state.fieldErrors?.audience ? (
          <p className="text-[0.8125rem] text-danger">{state.fieldErrors.audience}</p>
        ) : null}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-[0.8125rem] font-medium text-ink">Channels</legend>
        <div className="flex flex-wrap gap-4">
          {NOTIFICATION_CHANNELS.map((channel) => (
            <label key={channel} className="flex items-center gap-2 text-[0.8125rem] text-ink-muted">
              <input
                type="checkbox"
                name="channel"
                value={channel}
                defaultChecked={channel === "in_app"}
                className="h-4 w-4 rounded border-line-strong accent-[var(--brand)]"
              />
              {NOTIFICATION_CHANNEL_LABELS[channel]}
            </label>
          ))}
        </div>
        <p className="text-[0.8125rem] text-ink-muted">
          No email or WhatsApp provider is connected in this build: those messages are recorded with
          a delivery status so the log is real, but nothing leaves the system.
        </p>
      </fieldset>

      <Checkbox
        name="schedule"
        label="Schedule it instead of sending now"
        checked={scheduled}
        onChange={(event) => setScheduled(event.target.checked)}
      />
      {scheduled ? (
        <TextInput
          label="Send at"
          name="scheduledFor"
          type="datetime-local"
          defaultValue={state.values?.scheduledFor}
          error={state.fieldErrors?.scheduledFor}
        />
      ) : null}

      <FormAlert tone="info">Sending to residents of {propertyName}.</FormAlert>

      <FormActions>
        <SubmitButton pendingLabel="Sending…">{scheduled ? "Schedule" : "Send now"}</SubmitButton>
      </FormActions>
    </form>
  );
}

export function RemindersForm({ propertyId }: { propertyId: string }) {
  const [state, action] = useActionState(sendDuesRemindersAction, idleForm);
  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ propertyId }} />
      <FormResult state={state} />

      <p className="text-[0.8125rem] text-ink-muted">
        One reminder per overdue invoice per day. Running this again today adds nothing, so a
        resident is never messaged twice about the same invoice.
      </p>

      <fieldset className="space-y-2">
        <legend className="text-[0.8125rem] font-medium text-ink">Channels</legend>
        <div className="flex flex-wrap gap-4">
          {NOTIFICATION_CHANNELS.map((channel) => (
            <label key={channel} className="flex items-center gap-2 text-[0.8125rem] text-ink-muted">
              <input
                type="checkbox"
                name="channel"
                value={channel}
                defaultChecked={channel === "in_app"}
                className="h-4 w-4 rounded border-line-strong accent-[var(--brand)]"
              />
              {NOTIFICATION_CHANNEL_LABELS[channel]}
            </label>
          ))}
        </div>
      </fieldset>

      <FormActions>
        <SubmitButton pendingLabel="Queueing…">Send reminders</SubmitButton>
      </FormActions>
    </form>
  );
}

/* ------------------------------------------------------------------ *
 * Staff
 * ------------------------------------------------------------------ */

export function StaffInviteForm({
  properties,
}: {
  properties: { id: string; name: string }[];
}) {
  const [state, action] = useActionState(inviteStaffAction, idleForm);
  const [allProperties, setAllProperties] = useState(false);

  return (
    <form action={action} className="space-y-4">
      <FormResult state={state} />
      <OneTimeSecret state={state} />

      <FormRow>
        <TextInput
          label="Name"
          name="name"
          required
          defaultValue={state.values?.name}
          error={state.fieldErrors?.name}
        />
        <TextInput
          label="Email"
          name="email"
          type="email"
          required
          hint="Their sign-in. Accounts are per person — no shared logins."
          defaultValue={state.values?.email}
          error={state.fieldErrors?.email}
        />
      </FormRow>

      <FormRow>
        <TextInput
          label="Phone"
          name="phone"
          type="tel"
          defaultValue={state.values?.phone}
          error={state.fieldErrors?.phone}
        />
        <Select
          label="Role"
          name="role"
          defaultValue={state.values?.role ?? "warden"}
          error={state.fieldErrors?.role}
        >
          {INVITABLE_ROLES.map((role) => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </Select>
      </FormRow>

      <Checkbox
        name="allProperties"
        label="Access to every property"
        checked={allProperties}
        onChange={(event) => setAllProperties(event.target.checked)}
      />

      {!allProperties ? (
        <fieldset className="space-y-2">
          <legend className="text-[0.8125rem] font-medium text-ink">Properties</legend>
          <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {properties.map((property) => (
              <label
                key={property.id}
                className="flex items-center gap-2 text-[0.8125rem] text-ink-muted"
              >
                <input
                  type="checkbox"
                  name="propertyId"
                  value={property.id}
                  className="h-4 w-4 rounded border-line-strong accent-[var(--brand)]"
                />
                {property.name}
              </label>
            ))}
          </div>
          {state.fieldErrors?.propertyIds ? (
            <p className="text-[0.8125rem] text-danger">{state.fieldErrors.propertyIds}</p>
          ) : null}
        </fieldset>
      ) : null}

      <FormActions>
        <SubmitButton pendingLabel="Inviting…">Invite staff member</SubmitButton>
      </FormActions>
    </form>
  );
}

/* ------------------------------------------------------------------ *
 * Import
 * ------------------------------------------------------------------ */

export function ImportUploadForm({ propertyId }: { propertyId: string }) {
  const [state, action] = useActionState(stageImportAction, idleForm);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ propertyId }} />
      <FormResult state={state} />

      <div className="space-y-1.5">
        <label htmlFor="import-file" className="block text-[0.8125rem] font-medium text-ink">
          Spreadsheet (CSV)
        </label>
        <input
          id="import-file"
          type="file"
          name="file"
          required
          accept=".csv,text/csv"
          className="w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-surface-muted file:px-2.5 file:py-1 file:text-[0.8125rem] file:text-ink"
        />
        <p className="text-[0.8125rem] text-ink-muted">
          Checked first, written second. Nothing is created until you review the result.
        </p>
        {state.fieldErrors?.file ? (
          <p className="text-[0.8125rem] text-danger">{state.fieldErrors.file}</p>
        ) : null}
      </div>

      <FormActions>
        <SubmitButton pendingLabel="Checking…">Check the file</SubmitButton>
      </FormActions>
    </form>
  );
}

export function ApplyImportForm({
  importId,
  rowsValid,
}: {
  importId: string;
  rowsValid: number;
}) {
  const [state, action] = useActionState(applyImportAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ importId }} />
      <FormResult state={state} />
      <p className="text-[0.8125rem] text-ink-muted">
        {rowsValid} valid row(s) will be created. Rows with errors are left alone, and applying the
        same import again does nothing.
      </p>
      <FormActions>
        <SubmitButton pendingLabel="Importing…" disabled={rowsValid === 0}>
          Import {rowsValid} resident{rowsValid === 1 ? "" : "s"}
        </SubmitButton>
      </FormActions>
    </form>
  );
}

export function DiscardImportForm({ importId }: { importId: string }) {
  const [state, action] = useActionState(discardImportAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ importId }} />
      <FormResult state={state} />
      <FormActions>
        <SubmitButton variant="ghost" pendingLabel="Discarding…">
          Discard this staged file
        </SubmitButton>
      </FormActions>
    </form>
  );
}

/* ------------------------------------------------------------------ *
 * Plan and support
 * ------------------------------------------------------------------ */

export function PlanChangeForm({
  planCode,
  planName,
  priceLabel,
  capacityLabel,
  current,
}: {
  planCode: string;
  planName: string;
  priceLabel: string;
  capacityLabel: string;
  current: boolean;
}) {
  const [state, action] = useActionState(changePlanAction, idleForm);
  return (
    <form action={action} className="space-y-2">
      <Hidden values={{ planCode }} />
      {state.status === "error" && state.message ? (
        <FormAlert tone="error">{state.message}</FormAlert>
      ) : null}
      <SubmitButton
        variant={current ? "secondary" : "primary"}
        size="sm"
        className="w-full"
        disabled={current}
        pendingLabel="Changing…"
      >
        {current ? "Current plan" : `Switch to ${planName}`}
      </SubmitButton>
      <p className="text-center text-[0.6875rem] text-ink-subtle">
        {priceLabel} · {capacityLabel}
      </p>
    </form>
  );
}

export function SupportCaseForm() {
  const [state, action] = useActionState(createSupportCaseAction, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success") {
      const timer = setTimeout(() => modal.close(), 900);
      return () => clearTimeout(timer);
    }
  }, [state.status, modal]);

  return (
    <form action={action} className="space-y-4">
      <FormResult state={state} />
      <TextInput
        label="Subject"
        name="subject"
        required
        defaultValue={state.values?.subject}
        error={state.fieldErrors?.subject}
      />
      <Select label="Priority" name="priority" defaultValue={state.values?.priority ?? "normal"}>
        {TICKET_PRIORITIES.map((priority) => (
          <option key={priority} value={priority}>
            {TICKET_PRIORITY_LABELS[priority]}
          </option>
        ))}
      </Select>
      <TextArea
        label="What is happening"
        name="body"
        required
        rows={5}
        hint="Include what you expected and what happened instead."
        defaultValue={state.values?.body}
        error={state.fieldErrors?.body}
      />
      <FormActions>
        <SubmitButton pendingLabel="Opening…">Open a case</SubmitButton>
      </FormActions>
    </form>
  );
}

export function SupportReplyForm({ caseId }: { caseId: string }) {
  const [state, action] = useActionState(replySupportCaseAction, idleForm);
  return (
    <form action={action} className="space-y-3">
      <Hidden values={{ caseId }} />
      <FormResult state={state} />
      <TextArea
        label="Reply"
        name="body"
        required
        rows={4}
        defaultValue={state.values?.body}
        error={state.fieldErrors?.body}
      />
      <FormActions>
        <SubmitButton pendingLabel="Sending…">Send reply</SubmitButton>
      </FormActions>
    </form>
  );
}

export function SupportStatusForm({
  caseId,
  statuses,
}: {
  caseId: string;
  statuses: { value: string; label: string }[];
}) {
  const [state, action] = useActionState(setSupportStatusAction, idleForm);
  return (
    <form action={action} className="flex items-end gap-2">
      <Hidden values={{ caseId }} />
      <Select label="Status" name="status" className="w-44" defaultValue={statuses[0]?.value}>
        {statuses.map((status) => (
          <option key={status.value} value={status.value}>
            {status.label}
          </option>
        ))}
      </Select>
      <SubmitButton size="sm" variant="secondary" pendingLabel="Saving…">
        Update
      </SubmitButton>
      {state.status === "error" ? (
        <span className="text-[0.75rem] text-danger">{state.message}</span>
      ) : null}
    </form>
  );
}
