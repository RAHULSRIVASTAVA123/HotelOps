import { NextResponse } from "next/server";

import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatIsoDate, type IsoDate } from "@/lib/domain/dates";
import { isAppError } from "@/lib/errors";
import { renderInvoicePdf } from "@/lib/pdf/documents";
import { getInvoiceDetail } from "@/lib/services/billing";
import { actorFromSession, serviceContext } from "@/lib/services/context";

/**
 * Invoice PDF. The same authorisation as the screen: a resident may download
 * their own invoice, staff need the permission and the property in scope.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  try {
    const actor = await requireMember();
    const db = await getDb();
    const ctx = serviceContext(db, actorFromSession(actor));
    const detail = await getInvoiceDetail(ctx, id);

    const pdf = await renderInvoicePdf({
      organisation: detail.organisationName,
      property: detail.propertyName,
      propertyAddress: [
        detail.propertyAddress,
        [detail.propertyCity, detail.propertyPincode].filter(Boolean).join(" "),
        detail.propertyPhone,
      ],
      isDemo: actor.org.isDemo,
      invoice: {
        number: detail.invoice.number,
        issueDate: detail.invoice.issueDate as IsoDate,
        dueDate: detail.invoice.dueDate as IsoDate,
        periodStart: detail.invoice.periodStart as IsoDate | null,
        periodEnd: detail.invoice.periodEnd as IsoDate | null,
        status: detail.invoice.status,
        subtotalPaise: detail.invoice.subtotalPaise,
        discountPaise: detail.invoice.discountPaise,
        lateFeePaise: detail.invoice.lateFeePaise,
        totalPaise: detail.invoice.totalPaise,
        paidPaise: detail.invoice.paidPaise,
        notes: detail.invoice.notes,
      },
      resident: {
        name: detail.residentName,
        code: detail.residentCode,
        phone: detail.residentPhone,
        room: detail.roomCode ? `${detail.roomCode}-${detail.bedLabel}` : null,
      },
      lines: detail.lines.map((line) => ({
        description: line.description,
        amountPaise: line.amountPaise,
      })),
      payments: detail.receipts.map((receipt) => ({
        receiptNumber: receipt.receiptNumber,
        amountPaise: receipt.amountPaise,
        receivedOn: formatIsoDate(receipt.receivedAt.toISOString().slice(0, 10) as IsoDate),
      })),
    });

    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="invoice-${detail.invoice.number}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (isAppError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Invoice PDF failed", error);
    return NextResponse.json({ error: "Could not produce the invoice." }, { status: 500 });
  }
}
