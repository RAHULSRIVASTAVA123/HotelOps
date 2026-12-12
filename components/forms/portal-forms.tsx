"use client";

import { useActionState } from "react";

import { Checkbox, FormActions, FormAlert, Select, SubmitButton } from "@/components/ui/form";
import { idleForm } from "@/lib/actions/form-state";
import { payOnlineAction } from "@/lib/actions/payments-sandbox";
import { markNoticeReadAction } from "@/lib/actions/operations";
import { formatPaise } from "@/lib/domain/money";

import { FormResult, Hidden } from "./common";

export function PayOnlineForm({
  residentId,
  invoiceId,
  amountPaise,
  invoiceNumber,
}: {
  residentId: string;
  invoiceId: string | null;
  amountPaise: number;
  invoiceNumber?: string;
}) {
  const [state, action] = useActionState(payOnlineAction, idleForm);

  return (
    <form action={action} className="space-y-4">
      <Hidden values={{ residentId, invoiceId, amountPaise: String(amountPaise) }} />
      <FormResult state={state} />

      <FormAlert tone="info" title="Sandbox payment">
        No real gateway is connected in this build. Choosing an outcome below makes the simulated
        provider send a signed confirmation to the server, exactly as a live one would — your
        browser never decides whether a payment succeeded.
      </FormAlert>

      <p className="text-sm text-ink">
        Paying <span className="font-semibold">{formatPaise(amountPaise)}</span>
        {invoiceNumber ? ` towards invoice ${invoiceNumber}` : ""}.
      </p>

      <Select label="What should the provider report?" name="outcome" defaultValue="succeeded">
        <option value="succeeded">Payment succeeds</option>
        <option value="failed">Payment is declined</option>
      </Select>

      <Checkbox
        name="duplicate"
        label="Send the confirmation twice"
        hint="Providers retry. This shows that the second callback does not create a second receipt."
      />

      <FormActions>
        <SubmitButton pendingLabel="Talking to the provider…">Pay {formatPaise(amountPaise)}</SubmitButton>
      </FormActions>
    </form>
  );
}

export function MarkNoticeReadForm({ notificationId }: { notificationId: string }) {
  const [, action] = useActionState(markNoticeReadAction, idleForm);
  return (
    <form action={action}>
      <Hidden values={{ notificationId }} />
      <SubmitButton size="sm" variant="ghost" pendingLabel="Saving…">
        Mark as read
      </SubmitButton>
    </form>
  );
}
