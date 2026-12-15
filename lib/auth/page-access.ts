import { APP_NAV } from "@/lib/nav";
import { permissionsForRole } from "@/lib/auth/permissions";
import type { RoleName } from "@/lib/domain/enums";

export function canAccessManagementPath(role: RoleName, pathname: string): boolean {
  const permissions = permissionsForRole(role);

  if (pathname === "/app/settings/sessions" || pathname.startsWith("/app/settings/sessions/")) {
    return true;
  }

  const restrictedRoutes: {
    prefix: string;
    permission:
      | "resident:create"
      | "resident:read"
      | "property:read"
      | "audit:read"
      | "subscription:read";
  }[] = [
    { prefix: "/app/residents/new", permission: "resident:create" },
    { prefix: "/app/search", permission: "resident:read" },
    { prefix: "/app/settings/properties", permission: "property:read" },
    { prefix: "/app/settings/audit", permission: "audit:read" },
    { prefix: "/app/settings/plan", permission: "subscription:read" },
  ];
  const restricted = restrictedRoutes.find(
    ({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (restricted) return permissions.has(restricted.permission);

  const entry = APP_NAV
    .filter(({ href }) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];

  if (!entry) return true;
  return entry.permissions.some((permission) => permissions.has(permission));
}
