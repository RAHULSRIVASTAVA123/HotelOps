import { NextResponse } from "next/server";

import { getDb } from "@/lib/db";
import { parseCallback, verifySignature } from "@/lib/payments/gateway";
import { handleProviderCallback } from "@/lib/services/payments";

/**
 * Payment provider callback.
 *
 * Runs without a signed-in user, so the signature is what authenticates it: the
 * body is verified against the shared secret before anything is read from it.
 * Providers retry, so the same callback may arrive several times — the handler
 * settles a payment once and acknowledges the rest.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-hostelops-signature");

  if (!verifySignature(rawBody, signature)) {
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const callback = parseCallback(parsed);
  if (!callback) {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }

  const db = await getDb();
  const result = await handleProviderCallback(db, callback);

  if (result.status === "unknown_payment") {
    // Acknowledged so the provider stops retrying; logged for investigation.
    console.warn("Payment callback for an unknown payment", callback.providerPaymentId);
    return NextResponse.json({ status: "ignored" }, { status: 202 });
  }

  return NextResponse.json({ status: result.status, paymentId: result.paymentId });
}
