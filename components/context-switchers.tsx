"use client";

import { useRef } from "react";
import { usePathname } from "next/navigation";
import { LogOut } from "lucide-react";

import { signOutAction, switchOrganisationAction, switchPropertyAction } from "@/lib/actions/auth";

const SELECT =
  "w-full appearance-none rounded-md border border-line bg-surface-subtle px-2.5 py-1.5 text-[0.8125rem] font-medium text-ink " +
  "hover:border-line-strong focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30";

export function PropertySwitcher({
  properties,
  activePropertyId,
}: {
  properties: { id: string; name: string; code: string; archived: boolean }[];
  activePropertyId: string | null;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const pathname = usePathname();

  return (
    <form ref={formRef} action={switchPropertyAction}>
      <input type="hidden" name="returnTo" value={pathname} />
      <label htmlFor="property-switcher" className="sr-only">
        Active property
      </label>
      <select
        id="property-switcher"
        name="propertyId"
        defaultValue={activePropertyId ?? ""}
        onChange={() => formRef.current?.requestSubmit()}
        className={SELECT}
      >
        {properties.map((property) => (
          <option key={property.id} value={property.id}>
            {property.name}
            {property.archived ? " (archived)" : ""}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="mt-1 text-[0.75rem] underline">
          Switch property
        </button>
      </noscript>
    </form>
  );
}

export function OrganisationSwitcher({
  organisations,
  activeOrgId,
}: {
  organisations: { id: string; name: string }[];
  activeOrgId: string | null;
}) {
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <form ref={formRef} action={switchOrganisationAction}>
      <label htmlFor="org-switcher" className="sr-only">
        Organisation
      </label>
      <select
        id="org-switcher"
        name="orgId"
        defaultValue={activeOrgId ?? ""}
        onChange={() => formRef.current?.requestSubmit()}
        className={SELECT}
      >
        {organisations.map((organisation) => (
          <option key={organisation.id} value={organisation.id}>
            {organisation.name}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="mt-1 text-[0.75rem] underline">
          Switch organisation
        </button>
      </noscript>
    </form>
  );
}

export function SignOutButton() {
  return (
    <form action={signOutAction}>
      <button
        type="submit"
        className="flex w-full items-center gap-2 rounded px-1 py-1.5 text-[0.8125rem] text-ink-muted hover:bg-surface-muted hover:text-ink"
      >
        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
        Sign out
      </button>
    </form>
  );
}
