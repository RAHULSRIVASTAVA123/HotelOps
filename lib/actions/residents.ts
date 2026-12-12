"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { BillingCycle, DocumentKind, VerificationStatus } from "@/lib/domain/enums";
import {
  addResidentDocument,
  createResident,
  inviteResidentToPortal,
  recordAgreementAcceptance,
  rejectResident,
  setDocumentVerification,
  setVerificationStatus,
  updateResident,
} from "@/lib/services/residents";
import {
  cancelAllocation,
  checkInResident,
  reserveBed,
  transferResident,
} from "@/lib/services/allocations";

import { checkboxValue, successForm, toFormState, type FormState } from "./form-state";
import { contextFromSession, resolvePropertyId, writableContextFromSession } from "./helpers";

function residentInput(formData: FormData) {
  return {
    name: String(formData.get("name") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    email: String(formData.get("email") ?? ""),
    gender: String(formData.get("gender") ?? ""),
    dateOfBirth: String(formData.get("dateOfBirth") ?? ""),
    permanentAddress: String(formData.get("permanentAddress") ?? ""),
    emergencyContactName: String(formData.get("emergencyContactName") ?? ""),
    emergencyContactPhone: String(formData.get("emergencyContactPhone") ?? ""),
    emergencyContactRelation: String(formData.get("emergencyContactRelation") ?? ""),
    rentPaise: String(formData.get("rent") ?? "0"),
    depositPaise: String(formData.get("deposit") ?? "0"),
    billingCycle: String(formData.get("billingCycle") ?? "monthly") as BillingCycle,
    joinedAt: String(formData.get("joinedAt") ?? ""),
  };
}

export async function createResidentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let residentId = "";
  try {
    const { ctx, actor } = await writableContextFromSession();
    const propertyId = resolvePropertyId(actor, String(formData.get("propertyId") ?? ""));

    const resident = await createResident(
      ctx,
      {
        propertyId,
        ...residentInput(formData),
        openingBalancePaise: String(formData.get("openingBalance") ?? ""),
        openingBalanceNote: String(formData.get("openingBalanceNote") ?? ""),
      },
      { allowDuplicate: checkboxValue(formData, "allowDuplicate") },
    );

    residentId = resident.id;
    revalidatePath("/app/residents");
    revalidatePath("/app");
  } catch (error) {
    return toFormState(error, formData);
  }

  redirect(`/app/residents/${residentId}?created=1`);
}

export async function updateResidentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");
    await updateResident(ctx, residentId, residentInput(formData));
    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/app/residents");
    return successForm("Resident details saved.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function setVerificationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");
    await setVerificationStatus(ctx, residentId, {
      status: String(formData.get("status") ?? "pending") as VerificationStatus,
      note: String(formData.get("note") ?? ""),
    });
    revalidatePath(`/app/residents/${residentId}`);
    return successForm("Verification updated.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function uploadDocumentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");
    const file = formData.get("file");

    if (!(file instanceof File) || file.size === 0) {
      return {
        status: "error",
        message: "Choose a file to upload.",
        fieldErrors: { file: "No file selected." },
      };
    }

    await addResidentDocument(ctx, residentId, {
      kind: String(formData.get("kind") ?? "identity") as DocumentKind,
      fileName: file.name,
      mimeType: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });

    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/portal/documents");
    return successForm("Document uploaded.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function verifyDocumentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const documentId = String(formData.get("documentId") ?? "");
    const residentId = String(formData.get("residentId") ?? "");
    await setDocumentVerification(
      ctx,
      documentId,
      String(formData.get("status") ?? "verified") as VerificationStatus,
    );
    revalidatePath(`/app/residents/${residentId}`);
    return successForm("Document marked.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function invitePortalAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");
    const result = await inviteResidentToPortal(ctx, residentId);
    revalidatePath(`/app/residents/${residentId}`);

    if (result.alreadyLinked) {
      return successForm("This resident already has portal access.");
    }
    return successForm(
      result.temporaryPassword
        ? "Portal access created. Share the temporary password now — it is not shown again."
        : "Portal access linked to the existing account.",
      result.temporaryPassword
        ? { email: result.email, temporaryPassword: result.temporaryPassword }
        : { email: result.email },
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function rejectResidentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");
    await rejectResident(ctx, residentId, String(formData.get("reason") ?? ""));
    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/app/residents");
    return successForm("Application rejected.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function acceptAgreementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await contextFromSession();
    const residentId = String(formData.get("residentId") ?? "");
    await recordAgreementAcceptance(ctx, residentId);
    revalidatePath("/portal");
    revalidatePath(`/app/residents/${residentId}`);
    return successForm("Agreement acceptance recorded.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

/* ------------------------------------------------------------------ *
 * Allocation
 * ------------------------------------------------------------------ */

export async function reserveBedAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");

    await reserveBed(ctx, {
      residentId,
      bedId: String(formData.get("bedId") ?? ""),
      startDate: String(formData.get("startDate") ?? ""),
      rentPaise: String(formData.get("rent") ?? ""),
      holdHours: String(formData.get("holdHours") ?? "48"),
      reason: String(formData.get("reason") ?? ""),
    });

    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/app/rooms");
    revalidatePath("/app");
    return successForm("Bed reserved.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function checkInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");

    const result = await checkInResident(ctx, {
      residentId,
      effectiveDate: String(formData.get("effectiveDate") ?? ""),
      keysIssued: checkboxValue(formData, "keysIssued"),
      rulesAcknowledged: checkboxValue(formData, "rulesAcknowledged"),
      note: String(formData.get("note") ?? ""),
    });

    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/app/rooms");
    revalidatePath("/app");
    return successForm(
      result.alreadyCheckedIn
        ? "This resident was already checked in; nothing changed."
        : "Checked in. Billing starts from the effective date.",
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function transferAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");

    await transferResident(ctx, {
      residentId,
      toBedId: String(formData.get("toBedId") ?? ""),
      effectiveDate: String(formData.get("effectiveDate") ?? ""),
      rentPaise: String(formData.get("rent") ?? ""),
      reason: String(formData.get("reason") ?? ""),
    });

    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/app/rooms");
    return successForm("Resident transferred. The next invoice prorates both rooms.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function cancelAllocationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");
    await cancelAllocation(
      ctx,
      String(formData.get("allocationId") ?? ""),
      String(formData.get("reason") ?? ""),
    );
    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/app/rooms");
    return successForm("Hold released and the bed is sellable again.");
  } catch (error) {
    return toFormState(error, formData);
  }
}
