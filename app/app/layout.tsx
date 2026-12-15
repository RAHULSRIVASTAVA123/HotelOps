import { cookies, headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import type { ReactNode } from "react";

import { AppShell } from "@/components/app-shell";
import {
  OrganisationSwitcher,
  PropertySwitcher,
  SignOutButton,
} from "@/components/context-switchers";
import { GlobalSearch } from "@/components/global-search";
import { getActor } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/domain/enums";
import { canAccessManagementPath } from "@/lib/auth/page-access";
import { visibleNav } from "@/lib/nav";

export default async function ManagementLayout({ children }: { children: ReactNode }) {
  const actor = await getActor();

  if (!actor) redirect("/login");
  if (!actor.membership) {
    redirect(actor.user.isPlatformAdmin ? "/platform" : "/login");
  }
  // Residents and guardians have their own, much smaller application.
  if (actor.membership.role === "resident" || actor.membership.role === "guardian") {
    redirect("/portal");
  }
  const pathname = (await headers()).get("x-hostelops-pathname");
  if (pathname && !canAccessManagementPath(actor.membership.role, pathname)) forbidden();

  const theme = (await cookies()).get("hostelops_theme")?.value;
  const nav = visibleNav(actor.permissions as Set<string>);

  const properties = actor.properties.map((property) => ({
    id: property.id,
    name: property.name,
    code: property.code,
    archived: Boolean(property.archivedAt),
  }));

  return (
    <AppShell
      nav={nav}
      properties={properties}
      activePropertyId={actor.activePropertyId}
      organisations={actor.memberships.map((membership) => ({
        id: membership.orgId,
        name: membership.orgName,
      }))}
      activeOrgId={actor.membership.orgId}
      roleLabel={ROLE_LABELS[actor.membership.role]}
      userName={actor.user.name}
      userEmail={actor.user.email}
      isDemo={Boolean(actor.org?.isDemo)}
      theme={theme === "dark" || theme === "light" ? theme : "system"}
      propertySwitcher={
        <PropertySwitcher properties={properties} activePropertyId={actor.activePropertyId} />
      }
      organisationSwitcher={
        <OrganisationSwitcher
          organisations={actor.memberships.map((membership) => ({
            id: membership.orgId,
            name: membership.orgName,
          }))}
          activeOrgId={actor.membership.orgId}
        />
      }
      signOutControl={<SignOutButton />}
      topBarSlot={actor.permissions.has("resident:read") ? <GlobalSearch /> : null}
    >
      {children}
    </AppShell>
  );
}
