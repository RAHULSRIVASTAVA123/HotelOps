import Link from "next/link";

import { InvoiceStatusBadge, ResidentStatusBadge } from "@/components/ui/badge";
import { SearchForm } from "@/components/ui/search-form";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatIsoDate } from "@/lib/domain/dates";
import { formatPaise } from "@/lib/domain/money";
import { listInvoices } from "@/lib/services/billing";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listPayments } from "@/lib/services/payments";
import { searchResidents } from "@/lib/services/residents";
import { listTickets } from "@/lib/services/tickets";

export const metadata = { title: "Search" };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const term = (params.q ?? "").trim();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (term.length < 2) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Search" title="Find a record" />
        <Card>
          <EmptyState
            title="Type at least two characters"
            description="Search residents by name, code or phone; invoices and receipts by number; tickets by title."
            action={<SearchForm action="/app/search" placeholder="Search" />}
          />
        </Card>
      </div>
    );
  }

  const [residents, invoices, payments, tickets] = await Promise.all([
    searchResidents(ctx, term, 10),
    hasPerm(ctx, "invoice:read")
      ? listInvoices(ctx, { search: term, status: "all", pageSize: 8 })
      : Promise.resolve(null),
    hasPerm(ctx, "payment:read")
      ? listPayments(ctx, { search: term, status: "all", pageSize: 8 })
      : Promise.resolve(null),
    listTickets(ctx, { search: term, status: "all", pageSize: 8 }),
  ]);

  const nothing =
    residents.length === 0 &&
    (invoices?.rows.length ?? 0) === 0 &&
    (payments?.rows.length ?? 0) === 0 &&
    tickets.rows.length === 0;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Search"
        title={`Results for “${term}”`}
        description="Only records inside the properties your role can see."
        actions={<SearchForm action="/app/search" defaultValue={term} placeholder="Search" />}
      />

      {nothing ? (
        <Card>
          <EmptyState
            title="Nothing matched"
            description="Try a resident code such as R-0004, part of a phone number, or an invoice number."
          />
        </Card>
      ) : null}

      {residents.length > 0 ? (
        <Card>
          <CardHeader title={`Residents (${residents.length})`} />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Name</TH>
                  <TH>Code</TH>
                  <TH>Bed</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {residents.map((resident) => (
                  <TR key={resident.id}>
                    <TD>
                      <Link
                        href={`/app/residents/${resident.id}`}
                        className="font-medium text-brand-text hover:underline"
                      >
                        {resident.name}
                      </Link>
                      <span className="block text-[0.75rem] text-ink-subtle">{resident.phone}</span>
                    </TD>
                    <TD>{resident.code}</TD>
                    <TD>{resident.roomCode ? `${resident.roomCode}-${resident.bedLabel}` : "—"}</TD>
                    <TD>
                      <ResidentStatusBadge status={resident.status} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </Card>
      ) : null}

      {invoices && invoices.rows.length > 0 ? (
        <Card>
          <CardHeader title={`Invoices (${invoices.rows.length})`} />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Number</TH>
                  <TH>Resident</TH>
                  <TH>Due</TH>
                  <TH numeric>Outstanding</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {invoices.rows.map((invoice) => (
                  <TR key={invoice.id}>
                    <TD>
                      <Link
                        href={`/app/finance/invoices/${invoice.id}`}
                        className="font-medium text-brand-text hover:underline"
                      >
                        {invoice.number}
                      </Link>
                    </TD>
                    <TD>{invoice.residentName}</TD>
                    <TD>{formatIsoDate(invoice.dueDate)}</TD>
                    <TD numeric>{formatPaise(invoice.outstandingPaise)}</TD>
                    <TD>
                      <InvoiceStatusBadge status={invoice.status} overdue={invoice.overdue} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </Card>
      ) : null}

      {payments && payments.rows.length > 0 ? (
        <Card>
          <CardHeader title={`Receipts (${payments.rows.length})`} />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Receipt</TH>
                  <TH>Resident</TH>
                  <TH numeric>Amount</TH>
                  <TH>Reference</TH>
                </TR>
              </THead>
              <TBody>
                {payments.rows.map((payment) => (
                  <TR key={payment.id}>
                    <TD>
                      <Link
                        href={`/api/receipts/${payment.id}`}
                        className="font-medium text-brand-text hover:underline"
                      >
                        {payment.receiptNumber ?? "Pending"}
                      </Link>
                    </TD>
                    <TD>{payment.residentName}</TD>
                    <TD numeric>{formatPaise(payment.amountPaise)}</TD>
                    <TD className="text-ink-muted">
                      {payment.reference ?? payment.providerPaymentId ?? "—"}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </Card>
      ) : null}

      {tickets.rows.length > 0 ? (
        <Card>
          <CardHeader title={`Maintenance (${tickets.rows.length})`} />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Issue</TH>
                  <TH>Number</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {tickets.rows.map((ticket) => (
                  <TR key={ticket.id}>
                    <TD>
                      <Link
                        href={`/app/maintenance/${ticket.id}`}
                        className="font-medium text-brand-text hover:underline"
                      >
                        {ticket.title}
                      </Link>
                    </TD>
                    <TD>{ticket.number}</TD>
                    <TD className="capitalize text-ink-muted">
                      {ticket.status.replace(/_/g, " ")}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </Card>
      ) : null}
    </div>
  );
}
