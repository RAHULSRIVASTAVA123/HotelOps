"use client";

import { useActionState, useEffect, type ReactNode } from "react";

import { FormAlert, SubmitButton, TextArea } from "@/components/ui/form";
import { useModal } from "@/components/ui/modal";
import { idleForm, type FormState } from "@/lib/actions/form-state";
import type { ButtonVariant } from "@/components/ui/button";

export type ServerFormAction = (state: FormState, formData: FormData) => Promise<FormState>;

/** Hidden inputs, so a form can carry ids without a controlled component. */
export function Hidden({ values }: { values: Record<string, string | undefined | null> }) {
  return (
    <>
      {Object.entries(values).map(([name, value]) =>
        value === undefined || value === null ? null : (
          <input key={name} type="hidden" name={name} value={value} />
        ),
      )}
    </>
  );
}

export function FormResult({ state }: { state: FormState }) {
  if (state.status === "error" && state.message) {
    return <FormAlert tone="error">{state.message}</FormAlert>;
  }
  if (state.status === "success" && state.message) {
    return <FormAlert tone="success">{state.message}</FormAlert>;
  }
  return null;
}

/**
 * A short form that performs one action: optional reason, one button.
 *
 * Used for the small decisions that still need a record — voiding an invoice,
 * reversing a payment, archiving a property, revoking access — each of which
 * stores the reason it was given.
 */
export function ConfirmActionForm({
  action,
  values,
  label,
  pendingLabel,
  variant = "secondary",
  reasonLabel,
  reasonRequired = false,
  reasonPlaceholder,
  description,
  closeOnSuccess = true,
  children,
}: {
  action: ServerFormAction;
  values: Record<string, string | undefined | null>;
  label: string;
  pendingLabel?: string;
  variant?: ButtonVariant;
  reasonLabel?: string;
  reasonRequired?: boolean;
  reasonPlaceholder?: string;
  description?: ReactNode;
  closeOnSuccess?: boolean;
  children?: ReactNode;
}) {
  const [state, formAction] = useActionState(action, idleForm);
  const modal = useModal();

  useEffect(() => {
    if (state.status === "success" && closeOnSuccess) {
      const timer = setTimeout(() => modal.close(), 900);
      return () => clearTimeout(timer);
    }
  }, [state.status, closeOnSuccess, modal]);

  return (
    <form action={formAction} className="space-y-3">
      <Hidden values={values} />
      {description ? <p className="text-[0.8125rem] text-ink-muted">{description}</p> : null}
      <FormResult state={state} />
      {children}
      {reasonLabel ? (
        <TextArea
          label={reasonLabel}
          name="reason"
          required={reasonRequired}
          rows={3}
          placeholder={reasonPlaceholder}
          error={state.fieldErrors?.reason}
          defaultValue={state.values?.reason}
        />
      ) : null}
      <div className="flex justify-end gap-2">
        <SubmitButton variant={variant} pendingLabel={pendingLabel}>
          {label}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Shows a one-time secret (temporary password) returned by an action. */
export function OneTimeSecret({ state }: { state: FormState }) {
  if (state.status !== "success" || !state.result?.temporaryPassword) return null;
  return (
    <FormAlert tone="warning" title="Temporary password — shown once">
      <p className="mt-1">
        <span className="font-mono text-[0.8125rem]">{state.result.email}</span>
        {" · "}
        <span className="font-mono text-[0.8125rem] font-semibold">
          {state.result.temporaryPassword}
        </span>
      </p>
      <p className="mt-1.5">
        Pass this on directly and ask them to change it after signing in. It is stored only as a
        hash, so it cannot be shown again.
      </p>
    </FormAlert>
  );
}
