"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { and, eq, isNull } from "drizzle-orm";

import { sessions } from "@/lib/db/schema";

import { getActor } from "@/lib/auth/context";
import {
  createSession,
  ORG_COOKIE,
  PROPERTY_COOKIE,
  revokeSession,
  SESSION_COOKIE,
  SESSION_TTL_DAYS,
} from "@/lib/auth/session";
import { isStaffRole } from "@/lib/auth/permissions";
import { getDatabaseHandle, getDb } from "@/lib/db";
import { authenticate, registerOrganization } from "@/lib/services/accounts";
import type { OrgMode } from "@/lib/domain/enums";

import { successForm, toFormState, type FormState } from "./form-state";

const SECURE = process.env.NODE_ENV === "production";

async function setSessionCookie(token: string) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: SECURE,
    path: "/",
    maxAge: SESSION_TTL_DAYS * 86_400,
  });
}

/** Where a person lands after signing in, based on the role they hold. */
async function landingPath(): Promise<string> {
  const actor = await getActor();
  if (!actor) return "/login";
  if (!actor.membership) {
    return actor.user.isPlatformAdmin ? "/platform" : "/login";
  }
  if (actor.membership.role === "resident" || actor.membership.role === "guardian") {
    return "/portal";
  }
  if (isStaffRole(actor.membership.role)) return "/app";
  if (actor.user.isPlatformAdmin) return "/platform";
  return "/app";
}

export async function signInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let destination = "/app";

  try {
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    const db = await getDb();
    const requestHeaders = await headers();
    const forwardedAddresses = requestHeaders.get("x-forwarded-for")?.split(",");
    const clientAddress =
      requestHeaders.get("x-real-ip")?.trim() ??
      forwardedAddresses?.at(-1)?.trim();

    const { userId } = await authenticate(db, email, password, clientAddress);
    const userAgent = requestHeaders.get("user-agent");
    const { token } = await createSession(db, userId, userAgent);
    await setSessionCookie(token);

    // The organisation and property cookies belong to the previous session.
    const jar = await cookies();
    jar.delete(ORG_COOKIE);
    jar.delete(PROPERTY_COOKIE);

    destination = await landingPath();
  } catch (error) {
    return toFormState(error, formData);
  }

  return successForm("Signed in.", { destination });
}

export async function signUpAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const handle = await getDatabaseHandle();
    const result = await registerOrganization(handle.db, {
      organisationName: String(formData.get("organisationName") ?? ""),
      mode: String(formData.get("mode") ?? "pg") as OrgMode,
      propertyName: String(formData.get("propertyName") ?? ""),
      city: String(formData.get("city") ?? ""),
      contactName: String(formData.get("contactName") ?? ""),
      email: String(formData.get("email") ?? ""),
      phone: String(formData.get("phone") ?? ""),
      password: String(formData.get("password") ?? ""),
    });

    const userAgent = (await headers()).get("user-agent");
    const { token } = await createSession(handle.db, result.userId, userAgent);
    await setSessionCookie(token);

    const jar = await cookies();
    jar.set(ORG_COOKIE, result.orgId, { path: "/", sameSite: "lax", secure: SECURE });
    jar.set(PROPERTY_COOKIE, result.propertyId, { path: "/", sameSite: "lax", secure: SECURE });
  } catch (error) {
    return toFormState(error, formData);
  }

  redirect("/app?welcome=1");
}

export async function signOutAction(): Promise<void> {
  const actor = await getActor();
  if (actor) {
    const db = await getDb();
    await revokeSession(db, actor.sessionId);
  }

  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  jar.delete(ORG_COOKIE);
  jar.delete(PROPERTY_COOKIE);

  redirect("/login?signedOut=1");
}

/**
 * Ends every other session for this account. Used after a shared device, or
 * when someone suspects their password is known.
 */
export async function revokeOtherSessionsAction(): Promise<void> {
  const actor = await getActor();
  if (!actor) redirect("/login");

  const db = await getDb();
  const rows = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.userId, actor.user.id), isNull(sessions.revokedAt)));

  for (const row of rows) {
    if (row.id === actor.sessionId) continue;
    await revokeSession(db, row.id);
  }

  revalidatePath("/app/settings/sessions");
}

export async function switchOrganisationAction(formData: FormData): Promise<void> {
  const orgId = String(formData.get("orgId") ?? "");
  const actor = await getActor();
  if (!actor || !actor.memberships.some((membership) => membership.orgId === orgId)) {
    redirect("/app");
  }

  const jar = await cookies();
  jar.set(ORG_COOKIE, orgId, { path: "/", sameSite: "lax", secure: SECURE });
  jar.delete(PROPERTY_COOKIE);
  redirect("/app");
}

export async function switchPropertyAction(formData: FormData): Promise<void> {
  const propertyId = String(formData.get("propertyId") ?? "");
  const returnTo = String(formData.get("returnTo") ?? "/app");
  const actor = await getActor();
  if (!actor || !actor.properties.some((property) => property.id === propertyId)) {
    redirect("/app");
  }

  const jar = await cookies();
  jar.set(PROPERTY_COOKIE, propertyId, { path: "/", sameSite: "lax", secure: SECURE });
  redirect(returnTo.startsWith("/") ? returnTo : "/app");
}
