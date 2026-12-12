import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, Printer } from "lucide-react";

import { ConfirmActionForm } from "@/components/forms/common";
import { PaymentForm } from "@/components/forms/finance-forms";
import { InvoiceStatusBadge, PaymentStatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { voidInvoiceAction } from "@/lib/actions/finance";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime, formatIsoDate, todayIn } from "@/lib/domain/dates";
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { isAppError } from "@/lib/errors";
import { getInvoiceDetail, openInvoicesFor } from "@/lib/services/billing";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { balanceFor } from "@/lib/services/ledger";
import { newIdempotencyKey } from "@/lib/services/payments";

export const metadata = { title: "Invoice" };

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireMember();
  const { id } = await params;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  let detail;
  try {
    detail = await getInvoiceDetail(ctx, id);
  } catch (error) {
    if (isAppError(error) && (error.code === "not_found" || error.code === "forbidden")) notFound();
    throw error;
  }

  const { invoice } = detail;
  const today = todayIn(actor.org.timezone);
  const outstanding = invoice.totalPaise - invoice.paidPaise;
  const overdue = outstanding > 0 && invoice.dueDate < today && invoice.status !== "void";

  const balance = hasPerm(ctx, "payment:record")
    ? await balanceFor(db, invoice.residentId)
    : null;
  const openInvoices = hasPerm(ctx, "payment:record")
    ? await openInvoicesFor(db, invoice.residentId)
    : [];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${detail.propertyName} · ${invoice.cycleKey}`}
        title={`Invoice ${invoice.number}`}
        description={`Issued ${formatIsoDate(invoice.issueDate)} · due ${formatIsoDate(invoice.dueDate)}`}
        meta={<InvoiceStatusBadge status={invoice.status} overdue={overdue} />}
        actions={
          <>
            <ButtonLink href={`/api/invoices/${invoice.id}`} variant="secondary">
              <Download className="h-4 w-4" aria-hidden="true" />
              PDF
            </ButtonLink>
            <ButtonLink href={`/app/finance/invoices/${invoice.id}/print`} variant="secondary">
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print view
            </ButtonLink>

            {hasPerm(ctx, "payment:record") && outstanding > 0 && invoice.status !== "void" ? (
              <Modal
                trigger="Record payment"
                triggerVariant="primary"
                triggerSize="md"
                title="Record a payment"
              >
                <PaymentForm
                  residentId={invoice.residentId}
                  residentName={detail.residentName}
                  today={today}
                  duesPaise={balance?.duesPaise ?? outstanding}
                  openInvoices={openInvoices.map((entry) => ({
                    id: entry.id,
                    number: entry.number,
                    dueDate: entry.dueDate,
                    outstandingPaise: entry.outstandingPaise,
                  }))}
                  idempotencyKey={newIdempotencyKey()}
                />
              </Modal>
            ) : null}

            {hasPerm(ctx, "invoice:void") && invoice.status !== "void" && invoice.paidPaise === 0 ? (
              <Modal
                trigger="Void"
                triggerSize="md"
                triggerVariant="ghost"
                title="Void this invoice"
                width="sm"
              >
                <ConfirmActionForm
                  action={voidInvoiceAction}
                  values={{ invoiceId: invoice.id }}
                  label="Void invoice"
                  variant="danger"
                  reasonLabel="Reason"
                  reasonRequired
                  reasonPlaceholder="Issued against the wrong resident"
                  description="The charge is reversed on the resident's statement and the invoice stays visible as void. This is only possible while no payment is attached."
                />
              </Modal>
            ) : null}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHeader title="Charges" />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Description</TH>
                  <TH>Type</TH>
                  <TH numeric>Amount</TH>
                </TR>
              </THead>
              <TBody>
                {detail.lines.map((line) => (
                  <TR key={line.id}>
                    <TD>{line.description}</TD>
                    <TD className="capitalize text-ink-muted">{line.kind.replace(/_/g, " ")}</TD>
                    <TD numeric>{formatPaise(line.amountPaise)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>

          <CardBody className="border-t border-line">
            <dl className="ml-auto max-w-xs space-y-1.5 text-[0.8125rem]">
              <div className="flex justify-between">
                <dt className="text-ink-muted">Subtotal</dt>
                <dd className="tabular text-ink">{formatPaise(invoice.subtotalPaise)}</dd>
              </div>
              {invoice.discountPaise > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Discount</dt>
                  <dd className="tabular text-ink">− {formatPaise(invoice.discountPaise)}</dd>
                </div>
              ) : null}
              {invoice.lateFeePaise > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Late fee</dt>
                  <dd className="tabular text-ink">{formatPaise(invoice.lateFeePaise)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-line pt-1.5 font-semibold">
                <dt className="text-ink">Total</dt>
                <dd className="tabular text-ink">{formatPaise(invoice.totalPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Paid</dt>
                <dd className="tabular text-ink">{formatPaise(invoice.paidPaise)}</dd>
              </div>
              <div className="flex justify-between font-semibold">
                <dt className={overdue ? "text-danger" : "text-ink"}>Outstanding</dt>
                <dd className={`tabular ${overdue ? "text-danger" : "text-ink"}`}>
                  {formatPaise(outstanding)}
                </dd>
              </div>
            </dl>
          </CardBody>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Billed to" />
            <CardBody className="space-y-1 text-[0.8125rem]">
              <p className="font-medium text-ink">
                <Link href={`/app/residents/${invoice.residentId}`} className="hover:underline">
                  {detail.residentName}
                </Link>
              </p>
              <p className="text-ink-muted">{detail.residentCode}</p>
              <p className="text-ink-muted">{detail.residentPhone}</p>
              {detail.roomCode ? (
                <p className="text-ink-muted">
                  Room {detail.roomCode}-{detail.bedLabel}
                </p>
              ) : null}
              {invoice.periodStart ? (
                <p className="pt-2 text-ink-muted">
                  Period {formatIsoDate(invoice.periodStart)} –{" "}
                  {formatIsoDate(invoice.periodEnd ?? invoice.periodStart)}
                </p>
              ) : null}
              {invoice.notes ? (
                <p className="pt-2 text-ink-muted">{invoice.notes}</p>
              ) : null}
              {invoice.voidReason ? (
                <p className="pt-2 text-danger">Voided: {invoice.voidReason}</p>
              ) : null}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Payments against this invoice" />
            {detail.receipts.length === 0 ? (
              <CardBody className="text-[0.8125rem] text-ink-muted">
                Nothing received yet.
              </CardBody>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {detail.receipts.map((receipt) => (
                  <li
                    key={`${receipt.paymentId}-${receipt.receivedAt.toISOString()}`}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5"
                  >
                    <div className="min-w-0">
                      <p className="text-[0.8125rem] font-medium text-ink">
                        {formatPaise(receipt.amountPaise)}
                      </p>
                      <p className="text-[0.75rem] text-ink-subtle">
                        {receipt.receiptNumber ?? "Pending receipt"} ·{" "}
                        {PAYMENT_METHOD_LABELS[receipt.method as PaymentMethod]} ·{" "}
                        {formatDateTime(receipt.receivedAt, actor.org.timezone)}
                      </p>
                    </div>
                    <PaymentStatusBadge status={receipt.status as "succeeded"} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
