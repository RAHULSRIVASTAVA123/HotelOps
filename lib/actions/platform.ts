"use server";

import { revalidatePath } from "next/cache";

import { requireActor } from "@/lib/auth/context";
import { permissionsForRole } from "@/lib/auth/permissions";
import { getDb } from "@/lib/db";
import type { SubscriptionStatus } from "@/lib/domain/enums";
import { AuthorizationError } from "@/lib/errors";
import { serviceContext, type ServiceContext } from "@/lib/services/context";
import { setSubscriptionStatus } from "@/lib/services/subscriptions";
import { grantSupportAccess, revokeSupportAccess } from "@/lib/services/support";

import { successForm, toFormState, type FormState } from "./form-state";

/**
 * Platform operators act outside any one organisation, so their context is
 * built from the platform flag on the user rather than from a membership.
 */
async function platformContext(): Promise<ServiceContext> {
  const actor = await requireActor();
  if (!actor.user.isPlatformAdmin) {
    throw new AuthorizationError("This action is limited to platform administrators.");
  }

  const db = await getDb();
  const permissions = new Set([
    ...permissionsForRole("platform_super_admin"),
    ...permissionsForRole("support_operator"),
  ]);

  return serviceContext(db, {
    userId: actor.user.id,
    label: actor.user.name,
    role: "platform_super_admin",
    // Platform actions always name the organisation they affect.
    orgId: actor.membership?.orgId ?? "",
    permissions,
    propertyIds: [],
    timezone: "Asia/Kolkata",
  });
}

export async function setAccountStatusAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const ctx = await platformContext();
    const orgId = String(formData.get("orgId") ?? "");
    const status = String(formData.get("status") ?? "active") as SubscriptionStatus;
    const reason = String(formData.get("reason") ?? "");

    if (!reason.trim()) {
      return {
        status: "error",
        message: "Record why the account status is changing.",
        fieldErrors: { reason: "A reason is required." },
      };
    }

    await setSubscriptionStatus(ctx, orgId, status, reason);
    revalidatePath("/platform");
    return successForm(`Account moved to ${status}.`);
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function grantSupportAccessAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const ctx = await platformContext();
    await grantSupportAccess(ctx, {
      orgId: String(formData.get("orgId") ?? ""),
      reason: String(formData.get("reason") ?? ""),
      hours: String(formData.get("hours") ?? "8"),
    });
    revalidatePath("/platform");
    return successForm("Access granted. It expires on its own and the customer can see it.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function revokeSupportAccessAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const ctx = await platformContext();
    await revokeSupportAccess(ctx, String(formData.get("grantId") ?? ""));
    revalidatePath("/platform");
    return successForm("Access revoked.");
  } catch (error) {
    return toFormState(error, formData);
  }
}
