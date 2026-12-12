"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { sandboxFeeFor, signPayload } from "@/lib/payments/gateway";
import { createPaymentIntent } from "@/lib/services/payments";

import { successForm, toFormState, type FormState } from "./form-state";
import { contextFromSession } from "./helpers";

async function baseUrl(): Promise<string> {
  const headerList = await headers();
  const host = headerList.get("x-forwarded-host") ?? headerList.get("host");
  const protocol = headerList.get("x-forwarded-proto") ?? "http";
  return `${protocol}://${host}`;
}

/**
 * Sandbox online payment.
 *
 * This stands in for a hosted checkout page. It does what a real integration
 * does: create a pending payment, then let the provider confirm it with a
 * signed server-to-server callback. The browser never decides the outcome, and
 * the duplicate option shows that a repeated callback does not pay twice.
 */
export async function payOnlineAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const { ctx } = await contextFromSession();

    const residentId = String(formData.get("residentId") ?? "");
    const invoiceId = String(formData.get("invoiceId") ?? "") || null;
    const amountPaise = Math.round(Number(formData.get("amountPaise") ?? 0));
    const outcome = String(formData.get("outcome") ?? "succeeded") as
      | "succeeded"
      | "failed";
    const duplicate = formData.get("duplicate") === "on";

    const intent = await createPaymentIntent(ctx, { residentId, amountPaise, invoiceId });

    const payload = JSON.stringify({
      providerPaymentId: intent.providerPaymentId,
      orgId: ctx.actor.orgId,
      residentId: intent.residentId,
      invoiceId: intent.invoiceId,
      amountPaise: intent.amountPaise,
      outcome,
      failureReason: outcome === "failed" ? "Card declined by the issuing bank" : null,
      feePaise: outcome === "succeeded" ? sandboxFeeFor(intent.amountPaise) : 0,
      occurredAt: new Date().toISOString(),
    });

    const url = `${await baseUrl()}/api/webhooks/payments`;
    const send = () =>
      fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-hostelops-signature": signPayload(payload),
        },
        body: payload,
        cache: "no-store",
      });

    const first = await send();
    if (!first.ok && first.status !== 202) {
      return {
        status: "error",
        message: "The provider could not confirm this payment. Nothing has been charged.",
      };
    }

    // A real provider retries; doing it here proves the second callback is a
    // no-op rather than a second receipt.
    if (duplicate) await send();

    revalidatePath("/portal/payments");
    revalidatePath("/portal");
    revalidatePath("/app/finance/payments");

    return successForm(
      outcome === "succeeded"
        ? duplicate
          ? "Payment confirmed. The provider sent the callback twice and only one receipt was created."
          : "Payment confirmed by the provider and applied to your dues."
        : "The provider declined the payment. Nothing has been charged, and the attempt is on the record.",
    );
  } catch (error) {
    return toFormState(error, formData);
  }
}
