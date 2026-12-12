import { notFound } from "next/navigation";

import { PayOnlineForm } from "@/components/forms/portal-forms";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/surface";
import { requireResident } from "@/lib/auth/portal";
import { formatIsoDate } from "@/lib/domain/dates";
import { formatPaise } from "@/lib/domain/money";
import { isAppError } from "@/lib/errors";
import { getInvoiceDetail } from "@/lib/services/billing";

export const metadata = { title: "Pay" };

export default async function PayInvoicePage({
  params,
}: {
  params: Promise<{ invoiceId: string }>;
}) {
  const { ctx, detail: residentDetail } = await requireResident();
  const { invoiceId } = await params;

  let invoiceDetail;
  try {
    invoiceDetail = await getInvoiceDetail(ctx, invoiceId);
  } catch (error) {
    if (isAppError(error) && (error.code === "not_found" || error.code === "forbidden")) notFound();
    throw error;
  }

  const { invoice } = invoiceDetail;
  if (invoice.residentId !== residentDetail.resident.id) notFound();

  const outstanding = invoice.totalPaise - invoice.paidPaise;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`Invoice ${invoice.number}`}
        title="Pay online"
        description={`Issued ${formatIsoDate(invoice.issueDate)}, due ${formatIsoDate(invoice.dueDate)}`}
        actions={<ButtonLink href="/portal/payments">Back to payments</ButtonLink>}
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
        <Card>
          <CardHeader title="What you are paying" />
          <CardBody>
            <ul className="space-y-1.5 text-[0.8125rem]">
              {invoiceDetail.lines.map((line) => (
                <li key={line.id} className="flex justify-between gap-4">
                  <span className="text-ink-muted">{line.description}</span>
                  <span className="tabular text-ink">{formatPaise(line.amountPaise)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-[0.8125rem]">
              <div className="flex justify-between">
                <dt className="text-ink-muted">Invoice total</dt>
                <dd className="tabular text-ink">{formatPaise(invoice.totalPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Already paid</dt>
                <dd className="tabular text-ink">{formatPaise(invoice.paidPaise)}</dd>
              </div>
              <div className="flex justify-between font-semibold">
                <dt className="text-ink">To pay now</dt>
                <dd className="tabular text-ink">{formatPaise(outstanding)}</dd>
              </div>
            </dl>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Payment" />
          <CardBody>
            {outstanding <= 0 ? (
              <p className="text-[0.8125rem] text-ink-muted">
                This invoice is settled. Nothing to pay.
              </p>
            ) : (
              <PayOnlineForm
                residentId={residentDetail.resident.id}
                invoiceId={invoice.id}
                amountPaise={outstanding}
                invoiceNumber={invoice.number}
              />
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
