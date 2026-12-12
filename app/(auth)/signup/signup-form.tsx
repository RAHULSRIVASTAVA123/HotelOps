"use client";

import { useActionState } from "react";
import Link from "next/link";

import { signUpAction } from "@/lib/actions/auth";
import { idleForm } from "@/lib/actions/form-state";
import { FormAlert, Select, SubmitButton, TextInput } from "@/components/ui/form";
import { ORG_MODES, ORG_MODE_LABELS } from "@/lib/domain/enums";

export function SignUpForm() {
  const [state, action] = useActionState(signUpAction, idleForm);
  const values = state.values ?? {};

  return (
    <form action={action} className="space-y-5 rounded-lg border border-line bg-surface p-5 shadow-ambient">
      <div>
        <h1 className="text-lg font-semibold text-ink">Create your organisation</h1>
        <p className="mt-1 text-[0.8125rem] text-ink-muted">
          You get a 14-day trial of the Starter plan. Add your first property now; rooms, beds and
          residents come next.
        </p>
      </div>

      {state.status === "error" && state.message ? (
        <FormAlert tone="error">{state.message}</FormAlert>
      ) : null}

      <div className="space-y-4">
        <TextInput
          label="Organisation name"
          name="organisationName"
          required
          autoComplete="organization"
          placeholder="Shanti Group of Hostels"
          defaultValue={values.organisationName}
          error={state.fieldErrors?.organisationName}
        />

        <Select
          label="What do you run?"
          name="mode"
          defaultValue={values.mode ?? "pg"}
          hint="This decides which modules are switched on. You can change it later."
          error={state.fieldErrors?.mode}
        >
          {ORG_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {ORG_MODE_LABELS[mode]}
            </option>
          ))}
        </Select>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput
            label="First property"
            name="propertyName"
            required
            placeholder="Shanti Residency"
            defaultValue={values.propertyName}
            error={state.fieldErrors?.propertyName}
          />
          <TextInput
            label="City"
            name="city"
            placeholder="Pune"
            defaultValue={values.city}
            error={state.fieldErrors?.city}
          />
        </div>

        <hr className="border-t border-line" />

        <TextInput
          label="Your name"
          name="contactName"
          required
          autoComplete="name"
          defaultValue={values.contactName}
          error={state.fieldErrors?.contactName}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput
            label="Email address"
            name="email"
            type="email"
            required
            autoComplete="email"
            defaultValue={values.email}
            error={state.fieldErrors?.email}
          />
          <TextInput
            label="Phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            placeholder="98765 43210"
            defaultValue={values.phone}
            error={state.fieldErrors?.phone}
          />
        </div>

        <TextInput
          label="Password"
          name="password"
          type="password"
          required
          autoComplete="new-password"
          hint="At least 10 characters. Nothing else to remember — no forced symbols."
          error={state.fieldErrors?.password}
        />
      </div>

      <SubmitButton className="w-full" pendingLabel="Creating your account…">
        Create organisation
      </SubmitButton>

      <p className="text-center text-[0.8125rem] text-ink-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-brand-text underline-offset-2 hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
