"use server";

import { revalidatePath } from "next/cache";

import type {
  NotificationChannel,
  PaymentMethod,
  SupportCaseStatus,
  TicketCategory,
  TicketPriority,
} from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import {
  approveSettlement,
  cancelNotice,
  completeCheckout,
  giveNotice,
  raiseDispute,
  recordInspection,
} from "@/lib/services/checkouts";
import { assignTicket, createTicket, updateTicketStatus } from "@/lib/services/tickets";
import {
  createAnnouncement,
  markNotificationRead,
  queueDuesReminders,
} from "@/lib/services/notifications";
import { inviteStaff, revokeStaffAccess } from "@/lib/services/accounts";
import { applyResidentImport, discardImport, stageResidentImport } from "@/lib/services/imports";
import { changePlan } from "@/lib/services/subscriptions";
import {
  addSupportMessage,
  createSupportCase,
  setSupportCaseStatus,
} from "@/lib/services/support";
import type { RoleName } from "@/lib/domain/enums";

import {
  checkboxValue,
  listValue,
  successForm,
  toFormState,
  type FormState,
} from "./form-state";
import { contextFromSession, resolvePropertyId, writableContextFromSession } from "./helpers";

/* ------------------------------------------------------------------ *
 * Maintenance
 * ------------------------------------------------------------------ */

export async function createTicketAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx, actor } = await writableContextFromSession();
    const propertyId = resolvePropertyId(
      actor,
      String(formData.get("propertyId") ?? "") || actor.resident?.propertyId,
    );

    const ticket = await createTicket(ctx, {
      propertyId,
      residentId: String(formData.get("residentId") ?? ""),
      roomId: String(formData.get("roomId") ?? ""),
      category: String(formData.get("category") ?? "other") as TicketCategory,
      priority: String(formData.get("priority") ?? "normal") as TicketPriority,
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
    });

    revalidatePath("/app/maintenance");
    revalidatePath("/portal/complaints");
    revalidatePath("/app");
    return successForm(`${ticket.number} raised.`, { ticketId: ticket.id, number: ticket.number });
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function assignTicketAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const ticketId = String(formData.get("ticketId") ?? "");

    await assignTicket(ctx, ticketId, {
      assignedTo: String(formData.get("assignedTo") ?? ""),
      assignedTeam: String(formData.get("assignedTeam") ?? ""),
      priority: (String(formData.get("priority") ?? "") || undefined) as TicketPriority | undefined,
      note: String(formData.get("note") ?? ""),
    });

    revalidatePath("/app/maintenance");
    revalidatePath(`/app/maintenance/${ticketId}`);
    return successForm("Assigned.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function updateTicketAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const ticketId = String(formData.get("ticketId") ?? "");

    await updateTicketStatus(ctx, ticketId, {
      status: String(formData.get("status") ?? "in_progress") as
        | "in_progress"
        | "resolved"
        | "closed"
        | "reopened",
      note: String(formData.get("note") ?? ""),
    });

    revalidatePath("/app/maintenance");
    revalidatePath(`/app/maintenance/${ticketId}`);
    revalidatePath("/portal/complaints");
    return successForm("Ticket updated.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

/* ------------------------------------------------------------------ *
 * Announcements
 * ------------------------------------------------------------------ */

export async function createAnnouncementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();

    const { recipients } = await createAnnouncement(ctx, {
      propertyId: String(formData.get("propertyId") ?? ""),
      title: String(formData.get("title") ?? ""),
      body: String(formData.get("body") ?? ""),
      audience: listValue(formData, "audience"),
      channels: listValue(formData, "channel") as NotificationChannel[],
      scheduledFor: String(formData.get("scheduledFor") ?? ""),
      sendNow: !formData.get("scheduledFor"),
    });

    revalidatePath("/app/announcements");
    revalidatePath("/portal/notices");
    return successForm(`Sent to ${recipients} recipient${recipients === 1 ? "" : "s"}.`);
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function sendDuesRemindersAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx, actor } = await writableContextFromSession();
    const propertyId = resolvePropertyId(actor, String(formData.get("propertyId") ?? ""));
    const channels = listValue(formData, "channel") as NotificationChannel[];

    const result = await queueDuesReminders(
      ctx,
      propertyId,
      channels.length > 0 ? channels : ["in_app"],
    );

    revalidatePath("/app/announcements");
    return successForm(
      result.queued === 0
        ? "Nothing to send — every overdue invoice has already been reminded today."
        : `${result.queued} reminder(s) queued. ${result.skipped} were already sent today and were not repeated.`,
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function markNoticeReadAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await contextFromSession();
    await markNotificationRead(ctx, String(formData.get("notificationId") ?? ""));
    revalidatePath("/portal/notices");
    return successForm("Marked as read.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

/* ------------------------------------------------------------------ *
 * Notice and checkout
 * ------------------------------------------------------------------ */

export async function giveNoticeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const residentId = String(formData.get("residentId") ?? "");

    const checkout = await giveNotice(ctx, {
      residentId,
      requestedExitDate: String(formData.get("requestedExitDate") ?? ""),
      reason: String(formData.get("reason") ?? ""),
    });

    revalidatePath("/app/checkouts");
    revalidatePath(`/app/residents/${residentId}`);
    revalidatePath("/portal");
    return successForm(
      `Notice recorded. Exit date is ${checkout.computedExitDate} under the ${checkout.noticePeriodDays}-day notice policy.`,
      { checkoutId: checkout.id },
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function cancelNoticeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const checkoutId = String(formData.get("checkoutId") ?? "");
    await cancelNotice(ctx, checkoutId, String(formData.get("reason") ?? ""));
    revalidatePath("/app/checkouts");
    revalidatePath(`/app/checkouts/${checkoutId}`);
    return successForm("Notice cancelled; the resident stays in residence.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function recordInspectionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const checkoutId = String(formData.get("checkoutId") ?? "");

    const deductions: { reason: string; amount: string }[] = [];
    for (let index = 0; index < 8; index += 1) {
      const reason = String(formData.get(`deductionReason${index}`) ?? "").trim();
      const amount = String(formData.get(`deductionAmount${index}`) ?? "").trim();
      if (!reason || !amount) continue;
      deductions.push({ reason, amount });
    }

    const checkout = await recordInspection(ctx, checkoutId, {
      note: String(formData.get("note") ?? ""),
      deductions,
    });

    revalidatePath("/app/checkouts");
    revalidatePath(`/app/checkouts/${checkoutId}`);
    return successForm(
      `Inspection recorded. Refundable at present: ${formatPaise(checkout.refundablePaise)}.`,
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function disputeSettlementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const checkoutId = String(formData.get("checkoutId") ?? "");
    await raiseDispute(ctx, checkoutId, String(formData.get("note") ?? ""));
    revalidatePath(`/app/checkouts/${checkoutId}`);
    revalidatePath("/app/checkouts");
    revalidatePath("/portal");
    return successForm("Dispute recorded. The settlement cannot be finalised until it is resolved.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function approveSettlementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const checkoutId = String(formData.get("checkoutId") ?? "");
    const checkout = await approveSettlement(ctx, checkoutId, String(formData.get("note") ?? ""));
    revalidatePath(`/app/checkouts/${checkoutId}`);
    revalidatePath("/app/checkouts");
    return successForm(
      `Settlement approved. ${formatPaise(checkout.refundablePaise)} is refundable.`,
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function completeCheckoutAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const checkoutId = String(formData.get("checkoutId") ?? "");

    const result = await completeCheckout(ctx, checkoutId, {
      method: String(formData.get("method") ?? "bank_transfer") as PaymentMethod,
      reference: String(formData.get("reference") ?? ""),
      exitConfirmed: checkboxValue(formData, "exitConfirmed"),
      idempotencyKey: String(formData.get("idempotencyKey") ?? ""),
    });

    revalidatePath("/app/checkouts");
    revalidatePath(`/app/checkouts/${checkoutId}`);
    revalidatePath("/app/rooms");
    revalidatePath("/app");

    return successForm(
      result.alreadyRefunded
        ? "This checkout was already completed; nothing was paid twice."
        : `Checkout complete. ${formatPaise(result.refundPaise)} refunded and the bed is in cleaning.`,
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

/* ------------------------------------------------------------------ *
 * Staff
 * ------------------------------------------------------------------ */

export async function inviteStaffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();

    const result = await inviteStaff(ctx, {
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      phone: String(formData.get("phone") ?? ""),
      role: String(formData.get("role") ?? "warden") as RoleName,
      allProperties: checkboxValue(formData, "allProperties"),
      propertyIds: listValue(formData, "propertyId"),
    });

    revalidatePath("/app/staff");
    return successForm(
      result.temporaryPassword
        ? "Invited. Share the temporary password now — it is not shown again."
        : "Invited. They can sign in with their existing password.",
      result.temporaryPassword
        ? { email: String(formData.get("email") ?? ""), temporaryPassword: result.temporaryPassword }
        : undefined,
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function revokeStaffAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    await revokeStaffAccess(
      ctx,
      String(formData.get("membershipId") ?? ""),
      String(formData.get("reason") ?? ""),
    );
    revalidatePath("/app/staff");
    return successForm("Access revoked and their open sessions ended.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

/* ------------------------------------------------------------------ *
 * Import
 * ------------------------------------------------------------------ */

export async function stageImportAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx, actor } = await writableContextFromSession();
    const propertyId = resolvePropertyId(actor, String(formData.get("propertyId") ?? ""));
    const file = formData.get("file");

    if (!(file instanceof File) || file.size === 0) {
      return {
        status: "error",
        message: "Choose a CSV file.",
        fieldErrors: { file: "No file selected." },
      };
    }
    if (file.size > 2 * 1024 * 1024) {
      return {
        status: "error",
        message: "That file is larger than 2 MB.",
        fieldErrors: { file: "Split the file and import it in parts." },
      };
    }

    const result = await stageResidentImport(ctx, {
      propertyId,
      fileName: file.name,
      csvText: await file.text(),
    });

    revalidatePath("/app/import");
    return successForm(
      result.duplicate
        ? `This file was already checked. ${result.rowsValid} of ${result.rowsTotal} rows are ready.`
        : `Checked ${result.rowsTotal} rows: ${result.rowsValid} ready, ${result.rowsInvalid} need fixing. Nothing has been written yet.`,
      { importId: result.importId },
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function applyImportAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    const importId = String(formData.get("importId") ?? "");
    const result = await applyResidentImport(ctx, importId);

    revalidatePath("/app/import");
    revalidatePath(`/app/import/${importId}`);
    revalidatePath("/app/residents");
    revalidatePath("/app/rooms");

    if (result.alreadyApplied) {
      return successForm(
        `This import was already applied: ${result.imported} residents were created. Nothing was repeated.`,
      );
    }

    const failures = result.failures.length
      ? ` ${result.failures.length} row(s) need attention — see the report.`
      : "";
    return successForm(
      `${result.imported} residents created, ${result.allocated} allocated to beds, ${result.skipped} skipped.${failures}`,
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function discardImportAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await writableContextFromSession();
    await discardImport(ctx, String(formData.get("importId") ?? ""));
    revalidatePath("/app/import");
    return successForm("Staged import discarded.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

/* ------------------------------------------------------------------ *
 * Plan and support
 * ------------------------------------------------------------------ */

export async function changePlanAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await contextFromSession();
    const overview = await changePlan(ctx, String(formData.get("planCode") ?? ""));
    revalidatePath("/app/settings/plan");
    return successForm(`Plan changed to ${overview.planName}.`);
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function createSupportCaseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await contextFromSession();
    const supportCase = await createSupportCase(ctx, {
      subject: String(formData.get("subject") ?? ""),
      body: String(formData.get("body") ?? ""),
      priority: String(formData.get("priority") ?? "normal") as TicketPriority,
    });
    revalidatePath("/app/support");
    return successForm(`Case ${supportCase.number} opened.`, { caseId: supportCase.id });
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function replySupportCaseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await contextFromSession();
    const caseId = String(formData.get("caseId") ?? "");
    await addSupportMessage(ctx, caseId, String(formData.get("body") ?? ""));
    revalidatePath(`/app/support/${caseId}`);
    revalidatePath("/platform/support");
    return successForm("Reply added.");
  } catch (error) {
    return toFormState(error, formData);
  }
}

export async function setSupportStatusAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    const { ctx } = await contextFromSession();
    const caseId = String(formData.get("caseId") ?? "");
    await setSupportCaseStatus(
      ctx,
      caseId,
      String(formData.get("status") ?? "closed") as SupportCaseStatus,
    );
    revalidatePath(`/app/support/${caseId}`);
    revalidatePath("/app/support");
    revalidatePath("/platform/support");
    return successForm("Case updated.");
  } catch (error) {
    return toFormState(error, formData);
  }
}
