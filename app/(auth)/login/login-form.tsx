"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { signInAction } from "@/lib/actions/auth";
import { idleForm } from "@/lib/actions/form-state";
import { FormAlert, SubmitButton, TextInput } from "@/components/ui/form";

export interface DemoAccount {
  label: string;
  role: string;
  email: string;
  password: string;
  description: string;
}

export function LoginForm({
  demoAccounts,
  signedOut,
}: {
  demoAccounts: DemoAccount[];
  signedOut: boolean;
}) {
  const [state, action] = useActionState(signInAction, idleForm);
  const [email, setEmail] = useState(state.values?.email ?? "");
  const [password, setPassword] = useState("");
  const router = useRouter();

  useEffect(() => {
    if (state.status === "success" && state.result?.destination) {
      router.replace(state.result.destination);
    }
  }, [router, state.result, state.status]);

  return (
    <div className="space-y-4">
      {signedOut ? <FormAlert tone="success">You have been signed out.</FormAlert> : null}

      <form action={action} className="space-y-4 rounded-lg border border-line bg-surface p-5 shadow-ambient">
        <div>
          <h1 className="text-lg font-semibold text-ink">Sign in</h1>
          <p className="mt-1 text-[0.8125rem] text-ink-muted">
            Staff and residents use the same sign-in; you are taken to the right place.
          </p>
        </div>

        {state.status === "error" && state.message ? (
          <FormAlert tone="error">{state.message}</FormAlert>
        ) : null}

        <TextInput
          label="Email address"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={state.fieldErrors?.email}
        />

        <TextInput
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={state.fieldErrors?.password}
        />

        <SubmitButton className="w-full" pendingLabel="Signing in…">
          Sign in
        </SubmitButton>

        <p className="text-center text-[0.8125rem] text-ink-muted">
          New here?{" "}
          <Link href="/signup" className="font-medium text-brand-text underline-offset-2 hover:underline">
            Create an organisation
          </Link>
        </p>
      </form>

      {demoAccounts.length > 0 ? (
        <section
          aria-label="Demo accounts"
          className="rounded-lg border border-line bg-surface-subtle p-4"
        >
          <h2 className="text-[0.8125rem] font-semibold text-ink">Demo accounts</h2>
          <p className="mt-1 text-[0.75rem] text-ink-muted">
            Each role sees a different application. Choose one to fill the form, then sign in.
          </p>
          <ul className="mt-3 space-y-1.5">
            {demoAccounts.map((account) => (
              <li key={account.email}>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(account.email);
                    setPassword(account.password);
                  }}
                  className="flex w-full items-start justify-between gap-3 rounded-md border border-line bg-surface px-3 py-2 text-left transition-colors hover:border-brand-border hover:bg-brand-soft/40"
                >
                  <span>
                    <span className="block text-[0.8125rem] font-medium text-ink">{account.label}</span>
                    <span className="block text-[0.75rem] text-ink-muted">{account.description}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[0.6875rem] text-ink-muted">
                    {account.role}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
