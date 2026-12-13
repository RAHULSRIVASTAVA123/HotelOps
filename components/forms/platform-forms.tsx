"use client";

import { useActionState } from "react";

import { FormActions, Select, SubmitButton, TextArea } from "@/components/ui/form";
import { idleForm } from "@/lib/actions/form-state";
import {
  grantSupportAccessAction,
  revokeSupportAccessAction,
  setAccountStatusAction,
} from "@/lib/actions/platform";
import { SUBSCRIPTION_STATUSES } from "@/lib/domain/enums";

import { FormResult, Hidden } from "./common";

export function AccountStatusForm({
  orgId,
  current,
}: {
  orgId: string;
  current: string;
}) {
  const [state, action] = useActionState(setAccountStatusAction, idleForm);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ orgId }} />
      <FormResult state={state} />

      <Select label="Status" name="status" defaultValue={current}>
        {SUBSCRIPTION_STATUSES.map((status) => (
          <option key={status} value={status}>
            {status}
          </option>
        ))}
      </Select>

      <p className="text-[0.8125rem] text-ink-muted">
        A suspended account becomes read-only: the customer keeps their records, their exports and
        their audit trail, and only new writes are refused.
      </p>

      <TextArea
        label="Reason"
        name="reason"
        required
        rows={2}
        placeholder="Third failed payment attempt; emailed on 12 December"
        defaultValue={state.values?.reason}
        error={state.fieldErrors?.reason}
      />

      <FormActions>
        <SubmitButton pendingLabel="Saving…">Change status</SubmitButton>
      </FormActions>
    </form>
  );
}

export function SupportGrantForm({ orgId, name }: { orgId: string; name: string }) {
  const [state, action] = useActionState(grantSupportAccessAction, idleForm);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ orgId }} />
      <FormResult state={state} />

      <p className="text-[0.8125rem] text-ink-muted">
        Grants you — by name — temporary access to {name}. The grant expires on its own, appears in
        the customer&apos;s settings, and is written to their audit trail. There is no standing
        impersonation.
      </p>

      <Select label="For how long" name="hours" defaultValue="8">
        <option value="1">1 hour</option>
        <option value="4">4 hours</option>
        <option value="8">8 hours</option>
        <option value="24">24 hours</option>
      </Select>

      <TextArea
        label="Why access is needed"
        name="reason"
        required
        rows={3}
        placeholder="Case SUP-0004: invoice total does not match the statement"
        defaultValue={state.values?.reason}
        error={state.fieldErrors?.reason}
      />

      <FormActions>
        <SubmitButton pendingLabel="Granting…">Grant access</SubmitButton>
      </FormActions>
    </form>
  );
}

export function RevokeGrantForm({ grantId }: { grantId: string }) {
  const [state, action] = useActionState(revokeSupportAccessAction, idleForm);
  return (
    <form action={action} className="flex items-center gap-2">
      <Hidden values={{ grantId }} />
      <SubmitButton size="sm" variant="ghost" pendingLabel="Revoking…">
        Revoke
      </SubmitButton>
      {state.status === "error" ? (
        <span className="text-[0.75rem] text-danger">{state.message}</span>
      ) : null}
    </form>
  );
}
