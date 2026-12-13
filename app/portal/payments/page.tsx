import { Download } from "lucide-react";

import { InvoiceStatusBadge, PaymentStatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireResident } from "@/lib/auth/portal";
import { formatDateTime, formatIsoDate, formatTimestampDate } from "@/lib/domain/dates";
import { LEDGER_ENTRY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { listInvoices } from "@/lib/services/billing";
import { listResidentLedger } from "@/lib/services/ledger";
import { listResidentPayments } from "@/lib/services/payments";

export const metadata = { title: "Payments" };

export default async function PortalPaymentsPage() {
  const { ctx, db, detail, timezone } = await requireResident();
  const resident = detail.resident;

  const [invoices, payments, ledger] = await Promise.all([
    listInvoices(ctx, { residentId: resident.id, status: "all", pageSize: 24 }),
    listResidentPayments(db, resident.id),
    listResidentLedger(db, resident.id),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Your money"
        title="Payments and statement"
        description="Every charge and every receipt, in the order they happened. Nothing here is edited after the fact — corrections appear as their own entries."
        actions={
          <ButtonLink href={`/api/exports/ledger?residentId=${resident.id}`} variant="secondary">
            <Download className="h-4 w-4" aria-hidden="true" />
            Download statement
          </ButtonLink>
        }
      />

      <StatGrid>
        <StatTile
          label="Outstanding"
          value={
            ledger.duesPaise > 0
              ? formatPaise(ledger.duesPaise)
              : ledger.duesPaise < 0
                ? `${formatPaise(-ledger.duesPaise)} in credit`
                : "Nothing"
          }
          tone={ledger.duesPaise > 0 ? "danger" : "success"}
        />
        <StatTile label="Deposit held" value={formatPaise(ledger.depositHeldPaise)} />
        <StatTile label="Monthly rent" value={formatPaise(resident.rentPaise)} />
        <StatTile label="Receipts" value={payments.length} />
      </StatGrid>

      <Card>
        <CardHeader title="Invoices" />
        {invoices.rows.length === 0 ? (
          <EmptyState title="No invoices yet" description="They will appear here when billing runs." />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Invoice</TH>
                  <TH>Period</TH>
                  <TH>Due</TH>
                  <TH numeric>Total</TH>
                  <TH numeric>Outstanding</TH>
                  <TH>Status</TH>
                  <TH>
                    <span className="sr-only">Actions</span>
                  </TH>
                </TR>
              </THead>
              <TBody>
                {invoices.rows.map((invoice) => (
                  <TR key={invoice.id}>
                    <TD>
                      <a
                        href={`/api/invoices/${invoice.id}`}
                        className="font-medium text-brand-text hover:underline"
                      >
                        {invoice.number}
                      </a>
                    </TD>
                    <TD>{invoice.cycleKey}</TD>
                    <TD>{formatIsoDate(invoice.dueDate)}</TD>
                    <TD numeric>{formatPaise(invoice.totalPaise)}</TD>
                    <TD numeric>
                      {invoice.outstandingPaise > 0 ? formatPaise(invoice.outstandingPaise) : "—"}
                    </TD>
                    <TD>
                      <InvoiceStatusBadge status={invoice.status} overdue={invoice.overdue} />
                    </TD>
                    <TD>
                      {invoice.outstandingPaise > 0 && invoice.status !== "void" ? (
                        <ButtonLink href={`/portal/pay/${invoice.id}`} size="sm" variant="primary">
                          Pay
                        </ButtonLink>
                      ) : null}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>

      <Card>
        <CardHeader title="Receipts" description="Download any receipt as a PDF." />
        {payments.length === 0 ? (
          <CardBody className="text-[0.8125rem] text-ink-muted">Nothing received yet.</CardBody>
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Receipt</TH>
                  <TH>Received</TH>
                  <TH>Method</TH>
                  <TH numeric>Amount</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {payments.map((payment) => (
                  <TR key={payment.id}>
                    <TD>
                      {payment.receiptNumber ? (
                        <a
                          href={`/api/receipts/${payment.id}`}
                          className="font-medium text-brand-text hover:underline"
                        >
                          {payment.receiptNumber}
                        </a>
                      ) : (
                        <span className="text-ink-subtle">Awaiting confirmation</span>
                      )}
                      {payment.isDeposit ? (
                        <span className="block text-[0.75rem] text-ink-subtle">Deposit</span>
                      ) : null}
                    </TD>
                    <TD>{formatTimestampDate(payment.receivedAt, timezone)}</TD>
                    <TD>{PAYMENT_METHOD_LABELS[payment.method]}</TD>
                    <TD numeric>{formatPaise(payment.amountPaise)}</TD>
                    <TD>
                      <PaymentStatusBadge status={payment.status} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Statement"
          description="Charges, payments, deposits and any correction, oldest first."
        />
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH>Entry</TH>
                <TH numeric>Charge</TH>
                <TH numeric>Credit</TH>
                <TH numeric>Balance</TH>
              </TR>
            </THead>
            <TBody>
              {ledger.rows.map((entry) => (
                <TR key={entry.id}>
                  <TD>{formatDateTime(entry.occurredAt, timezone)}</TD>
                  <TD>
                    <span className="block text-ink">{entry.description}</span>
                    <span className="text-[0.75rem] text-ink-subtle">
                      {LEDGER_ENTRY_LABELS[entry.type]}
                      {entry.isDeposit ? " · deposit account" : ""}
                    </span>
                  </TD>
                  <TD numeric>{entry.debitPaise ? formatPaise(entry.debitPaise) : "—"}</TD>
                  <TD numeric>{entry.creditPaise ? formatPaise(entry.creditPaise) : "—"}</TD>
                  <TD numeric>{entry.isDeposit ? "—" : formatPaise(entry.runningPaise)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      </Card>
    </div>
  );
}
