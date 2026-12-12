import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Sandbox payment provider.
 *
 * No real gateway is connected in this build. What is modelled is the part that
 * matters for correctness: the provider — not the browser — is what confirms a
 * payment, it calls back over HTTP with a signed body, and it may call back
 * more than once for the same payment. The checkout page here stands in for the
 * provider's hosted page and posts the same signed callback a real one would.
 */

const DEV_SECRET = "hostelops-sandbox-webhook-secret";

export function webhookSecret(): string {
  return process.env.PAYMENT_WEBHOOK_SECRET?.trim() || DEV_SECRET;
}

export function newProviderPaymentId(): string {
  return `pay_${randomBytes(9).toString("hex")}`;
}

export function signPayload(rawBody: string): string {
  return createHmac("sha256", webhookSecret()).update(rawBody).digest("hex");
}

/** Constant-time comparison so a wrong signature cannot be guessed byte by byte. */
export function verifySignature(rawBody: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = signPayload(rawBody);
  const given = Buffer.from(signature, "utf8");
  const want = Buffer.from(expected, "utf8");
  return given.length === want.length && timingSafeEqual(given, want);
}

export interface ProviderCallback {
  providerPaymentId: string;
  orgId: string;
  residentId: string;
  invoiceId?: string | null;
  amountPaise: number;
  /** Provider's own result; the client cannot choose this. */
  outcome: "succeeded" | "failed" | "reversed";
  failureReason?: string | null;
  feePaise?: number;
  occurredAt?: string;
}

export function parseCallback(body: unknown): ProviderCallback | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;

  const providerPaymentId = typeof value.providerPaymentId === "string" ? value.providerPaymentId : null;
  const orgId = typeof value.orgId === "string" ? value.orgId : null;
  const residentId = typeof value.residentId === "string" ? value.residentId : null;
  const amountPaise = typeof value.amountPaise === "number" ? Math.trunc(value.amountPaise) : null;
  const outcome = value.outcome;

  if (!providerPaymentId || !orgId || !residentId || !amountPaise || amountPaise <= 0) return null;
  if (outcome !== "succeeded" && outcome !== "failed" && outcome !== "reversed") return null;

  return {
    providerPaymentId,
    orgId,
    residentId,
    invoiceId: typeof value.invoiceId === "string" ? value.invoiceId : null,
    amountPaise,
    outcome,
    failureReason: typeof value.failureReason === "string" ? value.failureReason : null,
    feePaise: typeof value.feePaise === "number" ? Math.trunc(value.feePaise) : 0,
    occurredAt: typeof value.occurredAt === "string" ? value.occurredAt : undefined,
  };
}

/**
 * Fee the sandbox provider deducts, so reconciliation has a gross and a net
 * figure to compare (FR-09): 2% of the amount.
 */
export function sandboxFeeFor(amountPaise: number): number {
  return Math.round(amountPaise * 0.02);
}
