import { NextResponse } from "next/server";

import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatIsoDate, type IsoDate } from "@/lib/domain/dates";
import { PAYMENT_METHOD_LABELS } from "@/lib/domain/enums";
import { isAppError } from "@/lib/errors";
import { renderReceiptPdf } from "@/lib/pdf/documents";
import { actorFromSession, serviceContext } from "@/lib/services/context";
import { balanceFor } from "@/lib/services/ledger";
import { getPaymentDetail } from "@/lib/services/payments";

/** Receipt PDF, with the same authorisation rules as the payment record. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  try {
    const actor = await requireMember();
    const db = await getDb();
    const ctx = serviceContext(db, actorFromSession(actor));

    const detail = await getPaymentDetail(ctx, id);
    const balance = await balanceFor(db, detail.payment.residentId);

    if (!detail.payment.receiptNumber) {
      return NextResponse.json(
        { error: "This payment has not been confirmed yet, so there is no receipt." },
        { status: 409 },
      );
    }

    const pdf = await renderReceiptPdf({
      organisation: actor.org.name,
      property: detail.propertyName,
      propertyAddress: [detail.propertyCity],
      isDemo: actor.org.isDemo,
      receipt: {
        number: detail.payment.receiptNumber,
        receivedOn: formatIsoDate(
          detail.payment.receivedAt.toISOString().slice(0, 10) as IsoDate,
        ),
        method: PAYMENT_METHOD_LABELS[detail.payment.method],
        reference: detail.payment.reference ?? detail.payment.providerPaymentId,
        amountPaise: detail.payment.amountPaise,
        isDeposit: detail.payment.isDeposit,
        status: detail.payment.status,
      },
      resident: {
        name: detail.residentName,
        code: detail.residentCode,
        phone: "",
      },
      allocations: detail.allocations.map((allocation) => ({
        invoiceNumber: allocation.number,
        amountPaise: allocation.amountPaise,
      })),
      balanceAfterPaise: balance.duesPaise,
    });

    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="receipt-${detail.payment.receiptNumber}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (isAppError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Receipt PDF failed", error);
    return NextResponse.json({ error: "Could not produce the receipt." }, { status: 500 });
  }
}
