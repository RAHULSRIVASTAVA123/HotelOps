import Link from "next/link";
import { BedDouble, FileText, MessageSquare, Receipt } from "lucide-react";

import { AgreementForm } from "@/components/forms/resident-forms";
import { NoticeForm } from "@/components/forms/checkout-forms";
import { Badge, InvoiceStatusBadge, ResidentStatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import {
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  PageHeader,
} from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { requireResident } from "@/lib/auth/portal";
import { formatIsoDate, relativeDays, todayIn } from "@/lib/domain/dates";
import { formatPaise } from "@/lib/domain/money";
import { listInvoices } from "@/lib/services/billing";
import { listCheckouts } from "@/lib/services/checkouts";
import { listResidentNotifications } from "@/lib/services/notifications";
import { listTickets } from "@/lib/services/tickets";

export const metadata = { title: "Your home" };

export default async function PortalHomePage() {
  const { actor, ctx, detail, timezone } = await requireResident();
  const resident = detail.resident;
  const today = todayIn(timezone);

  const [invoices, tickets, notices, checkouts] = await Promise.all([
    listInvoices(ctx, { residentId: resident.id, status: "all", pageSize: 5 }),
    listTickets(ctx, { status: "open", pageSize: 5 }),
    listResidentNotifications(ctx, resident.id),
    listCheckouts(ctx, { status: "open" }),
  ]);

  const nextDue = invoices.rows.find((invoice) => invoice.outstandingPaise > 0);
  const myCheckout = checkouts.find((row) => row.checkout.residentId === resident.id);
  const unreadNotices = notices.filter((notice) => !notice.readAt).length;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${detail.propertyName} · ${resident.code}`}
        title={`Hello, ${resident.name.split(" ")[0]}`}
        description="Your room, your dues and anything that needs you."
        meta={
          <>
            <ResidentStatusBadge status={resident.status} />
            {detail.roomCode ? (
              <Badge tone="brand">
                Room {detail.roomCode}-{detail.bedLabel}
              </Badge>
            ) : null}
          </>
        }
      />

      {!resident.agreementAcceptedAt ? (
        <Card>
          <CardHeader
            title="Accept the house rules"
            description="Please read and accept the agreement so your record is complete."
          />
          <CardBody>
            <AgreementForm residentId={resident.id} />
          </CardBody>
        </Card>
      ) : null}

      {myCheckout ? (
        <FormAlert tone="info" title="Your checkout is in progress">
          Exit date {formatIsoDate(myCheckout.checkout.computedExitDate)} (
          {relativeDays(today, myCheckout.checkout.computedExitDate)}). Status:{" "}
          {myCheckout.checkout.status}. Deposit held {formatPaise(myCheckout.depositHeldPaise)}.
        </FormAlert>
      ) : null}

      <StatGrid>
        <StatTile
          label="You owe"
          value={
            detail.balance.duesPaise > 0
              ? formatPaise(detail.balance.duesPaise)
              : detail.balance.duesPaise < 0
                ? `${formatPaise(-detail.balance.duesPaise)} in credit`
                : "Nothing"
          }
          caption={
            nextDue
              ? `Next due ${formatIsoDate(nextDue.dueDate)} (${relativeDays(today, nextDue.dueDate)})`
              : "No open invoice"
          }
          tone={detail.balance.duesPaise > 0 ? "danger" : "success"}
          href="/portal/payments"
        />
        <StatTile
          label="Deposit held"
          value={formatPaise(detail.balance.depositHeldPaise)}
          caption="Refundable at checkout, less anything agreed"
        />
        <StatTile
          label="Monthly rent"
          value={formatPaise(resident.rentPaise)}
          caption={`Billed ${resident.billingCycle}`}
        />
        <StatTile
          label="Open complaints"
          value={tickets.total}
          caption={unreadNotices > 0 ? `${unreadNotices} unread notice(s)` : "Nothing waiting"}
          href="/portal/complaints"
        />
      </StatGrid>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Your invoices"
            description="Pay online, or at the desk — either way it appears here."
            actions={
              <ButtonLink href="/portal/payments" size="sm">
                All payments
              </ButtonLink>
            }
          />
          {invoices.rows.length === 0 ? (
            <EmptyState
              icon={<Receipt className="h-4 w-4" aria-hidden="true" />}
              title="No invoices yet"
              description="Your first invoice will appear here when the billing cycle runs."
            />
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {invoices.rows.map((invoice) => (
                <li
                  key={invoice.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-[0.8125rem] font-medium text-ink">
                      {invoice.number} · {formatPaise(invoice.totalPaise)}
                    </p>
                    <p className="text-[0.75rem] text-ink-subtle">
                      Due {formatIsoDate(invoice.dueDate)}
                      {invoice.outstandingPaise > 0
                        ? ` · ${formatPaise(invoice.outstandingPaise)} outstanding`
                        : " · settled"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <InvoiceStatusBadge status={invoice.status} overdue={invoice.overdue} />
                    {invoice.outstandingPaise > 0 ? (
                      <ButtonLink href={`/portal/pay/${invoice.id}`} size="sm" variant="primary">
                        Pay
                      </ButtonLink>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Your room"
            actions={
              resident.status === "active" ? (
                <Modal
                  trigger="Give notice"
                  triggerSize="sm"
                  title="Give notice to vacate"
                  width="sm"
                >
                  <NoticeForm residentId={resident.id} today={today} />
                </Modal>
              ) : null
            }
          />
          <CardBody>
            <DescriptionList className="sm:grid-cols-2">
              <DescriptionItem label="Property">{detail.propertyName}</DescriptionItem>
              <DescriptionItem label="Room and bed">
                {detail.roomCode ? `${detail.roomCode}-${detail.bedLabel}` : "Not allocated yet"}
              </DescriptionItem>
              <DescriptionItem label="In residence since">
                {resident.joinedAt ? formatIsoDate(resident.joinedAt) : "—"}
              </DescriptionItem>
              <DescriptionItem label="Agreement">
                {resident.agreementAcceptedAt ? "Accepted" : "Not accepted"}
              </DescriptionItem>
            </DescriptionList>

            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
              <ButtonLink href="/portal/complaints" size="sm">
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                Raise a complaint
              </ButtonLink>
              <ButtonLink href="/portal/documents" size="sm">
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Your documents
              </ButtonLink>
              <ButtonLink href="/portal/payments" size="sm">
                <BedDouble className="h-3.5 w-3.5" aria-hidden="true" />
                Statement
              </ButtonLink>
            </div>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Recent notices"
          actions={
            <ButtonLink href="/portal/notices" size="sm">
              All notices
            </ButtonLink>
          }
        />
        {notices.length === 0 ? (
          <CardBody className="text-[0.8125rem] text-ink-muted">Nothing yet.</CardBody>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {notices.slice(0, 4).map((notice) => (
              <li key={notice.id} className="px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[0.8125rem] font-medium text-ink">{notice.subject}</p>
                  {!notice.readAt ? <Badge tone="info">New</Badge> : null}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[0.8125rem] text-ink-muted">{notice.body}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <p className="text-center text-[0.75rem] text-ink-subtle">
        Signed in as {actor.user.email}.{" "}
        <Link href="/portal/documents" className="text-brand-text hover:underline">
          Your documents
        </Link>{" "}
        are private to you and authorised staff.
      </p>
    </div>
  );
}
