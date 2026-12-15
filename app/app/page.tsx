import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BedDouble,
  CalendarCheck,
  IndianRupee,
  ShieldCheck,
  Wallet,
  Wrench,
} from "lucide-react";

import { Badge, PriorityBadge, TicketStatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { ShareBar, StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableEmpty, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime, formatIsoDate, relativeDays, todayIn } from "@/lib/domain/dates";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listInvoices } from "@/lib/services/billing";
import { arrivalsAndDepartures } from "@/lib/services/residents";
import { commandCentre } from "@/lib/services/reports";
import { listTickets } from "@/lib/services/tickets";
import { upcomingDepartures } from "@/lib/services/checkouts";
import { expireHolds } from "@/lib/services/allocations";

export const metadata = { title: "Overview" };

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const scope = actor.activePropertyId ? [actor.activePropertyId] : [];
  const today = todayIn(actor.org.timezone);

  // Expired reservations are released whenever the command centre is opened, so
  // a stale hold never keeps a bed off the market for long.
  if (hasPerm(ctx, "allocation:create")) {
    await expireHolds(ctx);
  }

  const summary = await commandCentre(ctx, scope);
  const canSeeResidents = hasPerm(ctx, "resident:read");
  const canSeeFinance = hasPerm(ctx, "invoice:read");
  const canSeeProperty = hasPerm(ctx, "property:read");

  const { arrivals } = canSeeResidents
    ? await arrivalsAndDepartures(ctx, scope)
    : { arrivals: [] };

  const departures = canSeeResidents ? await upcomingDepartures(ctx, scope) : [];

  const overdue = canSeeFinance
    ? await listInvoices(ctx, { propertyIds: scope, status: "overdue", pageSize: 6 })
    : null;

  const tickets = await listTickets(ctx, { propertyIds: scope, status: "open", pageSize: 6 });

  const alerts: { tone: "error" | "warning" | "info"; message: string; href: string }[] = [];
  if (summary.tickets.emergency > 0) {
    alerts.push({
      tone: "error",
      message: `${summary.tickets.emergency} emergency maintenance issue${summary.tickets.emergency === 1 ? "" : "s"} open`,
      href: "/app/maintenance?priority=emergency",
    });
  }
  if (summary.duesOverduePaise > 0) {
    alerts.push({
      tone: "warning",
      message: `${formatPaise(summary.duesOverduePaise)} overdue across ${summary.overdueResidents} resident${summary.overdueResidents === 1 ? "" : "s"}`,
      href: "/app/finance/invoices?status=overdue",
    });
  }
  if (summary.tickets.overdue > 0) {
    alerts.push({
      tone: "warning",
      message: `${summary.tickets.overdue} maintenance job${summary.tickets.overdue === 1 ? "" : "s"} past the response target`,
      href: "/app/maintenance?status=overdue",
    });
  }
  if (summary.pendingVerification > 0 && canSeeResidents) {
    alerts.push({
      tone: "info",
      message: `${summary.pendingVerification} resident record${summary.pendingVerification === 1 ? "" : "s"} waiting on document verification`,
      href: "/app/residents?status=onboarding",
    });
  }
  if (summary.unreconciledPayments > 0 && hasPerm(ctx, "payment:reconcile")) {
    alerts.push({
      tone: "info",
      message: `${summary.unreconciledPayments} payment${summary.unreconciledPayments === 1 ? "" : "s"} not yet matched to a settlement`,
      href: "/app/finance/reconciliation",
    });
  }

  return (
    <div className="space-y-5">
      {params.welcome === "1" ? (
        <FormAlert tone="success" title="Your organisation is ready">
          Add rooms and beds first, then residents. You can also bring a spreadsheet across from{" "}
          <Link href="/app/import" className="font-medium underline">
            Import data
          </Link>
          .
        </FormAlert>
      ) : null}

      <PageHeader
        eyebrow={`Today · ${formatIsoDate(today)}`}
        title={
          actor.properties.find((property) => property.id === actor.activePropertyId)?.name ??
          "No property selected"
        }
        description="The counts below are for the property selected in the sidebar. Every number links to the records it was counted from."
        actions={
          <>
            {hasPerm(ctx, "resident:create") ? (
              <ButtonLink href="/app/residents/new" variant="primary">
                Add resident
              </ButtonLink>
            ) : null}
            {hasPerm(ctx, "payment:record") ? (
              <ButtonLink href="/app/finance/payments?record=1" variant="secondary">
                Record payment
              </ButtonLink>
            ) : null}
          </>
        }
        meta={
          <>
            <Badge tone="neutral">Last refreshed {formatDateTime(summary.asOf, actor.org.timezone)}</Badge>
            {actor.properties.length > 1 ? (
              <Badge tone="neutral">
                {actor.properties.length} properties in your access — switch in the sidebar
              </Badge>
            ) : null}
          </>
        }
      />

      {alerts.length > 0 ? (
        <Card>
          <CardHeader
            title="Needs a decision"
            description="Ordered by how much it costs to leave alone."
          />
          <ul className="divide-y divide-[var(--border)]">
            {alerts.map((alert) => (
              <li key={alert.href}>
                <Link
                  href={alert.href}
                  className="flex items-center gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-surface-subtle sm:px-5"
                >
                  <AlertTriangle
                    className={
                      alert.tone === "error"
                        ? "h-4 w-4 shrink-0 text-danger"
                        : alert.tone === "warning"
                          ? "h-4 w-4 shrink-0 text-warning"
                          : "h-4 w-4 shrink-0 text-info"
                    }
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 text-ink">{alert.message}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-subtle" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <StatGrid>
        {canSeeProperty ? (
          <>
            <StatTile
              label="Occupancy"
              value={`${summary.occupancyPercent}%`}
              caption={`${summary.capacity.occupied + summary.capacity.reserved} of ${
                summary.capacity.beds - summary.capacity.unavailable
              } sellable beds committed`}
              tone="brand"
              href="/app/rooms"
              icon={<BedDouble className="h-4 w-4" aria-hidden="true" />}
            />
            <StatTile
              label="Sellable now"
              value={summary.sellableBeds}
              caption={`${summary.capacity.unavailable} bed(s) held back for cleaning or repair`}
              tone={summary.sellableBeds > 0 ? "success" : "neutral"}
              href="/app/rooms?state=vacant"
            />
          </>
        ) : null}
        {canSeeResidents ? (
          <StatTile
            label="Arrivals due"
            value={summary.arrivalsToday}
            caption="Reserved beds with a start date today or earlier"
            tone={summary.arrivalsToday > 0 ? "warning" : "neutral"}
            href="/app/residents?status=reserved"
            icon={<CalendarCheck className="h-4 w-4" aria-hidden="true" />}
          />
        ) : null}
        {canSeeFinance ? (
          <StatTile
            label="Overdue dues"
            value={formatPaise(summary.duesOverduePaise)}
            caption={`${formatPaise(summary.duesOutstandingPaise)} outstanding in total`}
            tone={summary.duesOverduePaise > 0 ? "danger" : "success"}
            href="/app/finance/invoices?status=overdue"
            icon={<IndianRupee className="h-4 w-4" aria-hidden="true" />}
          />
        ) : null}
        <StatTile
          label={hasPerm(ctx, "ticket:read") ? "Open complaints" : "Assigned open jobs"}
          value={summary.tickets.open}
          caption={
            hasPerm(ctx, "ticket:read")
              ? `${summary.tickets.unassigned} unassigned · ${summary.tickets.resolvedThisWeek} resolved this week`
              : `${summary.tickets.overdue} past response target`
          }
          tone={summary.tickets.overdue > 0 ? "warning" : "neutral"}
          href="/app/maintenance"
          icon={<Wrench className="h-4 w-4" aria-hidden="true" />}
        />
        {canSeeFinance ? (
          <StatTile
            label="Collected this month"
            value={formatPaise(summary.collectedThisMonthPaise)}
            caption={`${formatPaise(summary.depositHeldPaise)} held as refundable deposits`}
            tone="success"
            href="/app/finance/payments"
            icon={<Wallet className="h-4 w-4" aria-hidden="true" />}
          />
        ) : null}
      </StatGrid>

      {canSeeProperty ? (
      <Card>
        <CardHeader
          title="Bed states"
          description="Occupancy counts occupied and reserved beds against sellable capacity; beds under cleaning, repair or a block are excluded from sellable."
          actions={
            <ButtonLink href="/app/rooms" size="sm">
              Open the board
            </ButtonLink>
          }
        />
        <CardBody>
          <ShareBar
            total={summary.capacity.beds}
            segments={[
              { label: "Occupied", value: summary.capacity.occupied, className: "bg-brand" },
              { label: "Reserved", value: summary.capacity.reserved, className: "bg-warning" },
              { label: "Vacant", value: summary.capacity.vacant, className: "bg-success" },
              {
                label: "Cleaning, repair or blocked",
                value: summary.capacity.unavailable,
                className: "bg-info",
              },
            ]}
          />
          <p className="mt-3 text-[0.75rem] text-ink-subtle">
            {summary.capacity.rooms} rooms · {summary.capacity.beds} beds ·{" "}
            {summary.residentsActive} residents in residence
          </p>
        </CardBody>
      </Card>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        {canSeeResidents ? (
          <Card>
            <CardHeader
              title="Arrivals and departures"
              description="Reservations ready to check in, and notices with an exit date in the next fortnight."
            />
            {arrivals.length === 0 && departures.length === 0 ? (
              <EmptyState
                title="Nothing booked in or out"
                description="Reserved beds and residents on notice will appear here."
              />
            ) : (
              <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH>Resident</TH>
                      <TH>Bed</TH>
                      <TH>When</TH>
                      <TH>What</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {arrivals.map((arrival) => (
                      <TR key={`arrival-${arrival.residentId}`}>
                        <TD>
                          <Link
                            href={`/app/residents/${arrival.residentId}`}
                            className="font-medium text-brand-text hover:underline"
                          >
                            {arrival.name}
                          </Link>
                          <span className="block text-[0.75rem] text-ink-subtle">{arrival.code}</span>
                        </TD>
                        <TD>
                          {arrival.roomCode}-{arrival.bedLabel}
                        </TD>
                        <TD>
                          {formatIsoDate(arrival.startDate)}
                          <span className="block text-[0.75rem] text-ink-subtle">
                            {relativeDays(today, arrival.startDate)}
                          </span>
                        </TD>
                        <TD>
                          <Badge tone="warning" dot>
                            Check in
                          </Badge>
                        </TD>
                      </TR>
                    ))}
                    {departures.map((departure) => (
                      <TR key={`departure-${departure.checkout.id}`}>
                        <TD>
                          <Link
                            href={`/app/checkouts/${departure.checkout.id}`}
                            className="font-medium text-brand-text hover:underline"
                          >
                            {departure.residentName}
                          </Link>
                          <span className="block text-[0.75rem] text-ink-subtle">
                            {departure.residentCode}
                          </span>
                        </TD>
                        <TD>
                          {departure.roomCode ? `${departure.roomCode}-${departure.bedLabel}` : "—"}
                        </TD>
                        <TD>
                          {formatIsoDate(departure.checkout.computedExitDate)}
                          <span className="block text-[0.75rem] text-ink-subtle">
                            {relativeDays(today, departure.checkout.computedExitDate)}
                          </span>
                        </TD>
                        <TD>
                          <Badge tone="info" dot>
                            Checkout
                          </Badge>
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableWrap>
            )}
          </Card>
        ) : null}

        <Card>
          <CardHeader
            title="Maintenance queue"
            description={
              hasPerm(ctx, "ticket:read")
                ? "Emergencies first, then whatever is closest to its response target."
                : "The jobs assigned to you."
            }
            actions={
              <ButtonLink href="/app/maintenance" size="sm">
                All tickets
              </ButtonLink>
            }
          />
          {tickets.rows.length === 0 ? (
            <EmptyState
              icon={<Wrench className="h-4 w-4" aria-hidden="true" />}
              title="No open jobs"
              description="Complaints raised by residents and staff will appear here with a response target."
            />
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {tickets.rows.map((ticket) => (
                <li key={ticket.id}>
                  <Link
                    href={`/app/maintenance/${ticket.id}`}
                    className="flex flex-wrap items-center gap-2 px-4 py-2.5 transition-colors hover:bg-surface-subtle sm:px-5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">
                        {ticket.title}
                      </span>
                      <span className="block text-[0.75rem] text-ink-subtle">
                        {ticket.number} · {ticket.roomCode ? `Room ${ticket.roomCode} · ` : ""}
                        {ticket.assigneeName ?? "Unassigned"}
                        {ticket.slaDueAt
                          ? ` · due ${formatDateTime(ticket.slaDueAt, actor.org.timezone)}`
                          : ""}
                      </span>
                    </span>
                    <PriorityBadge priority={ticket.priority} />
                    {ticket.overdue ? <Badge tone="danger">Past target</Badge> : null}
                    <TicketStatusBadge status={ticket.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {overdue ? (
        <Card>
          <CardHeader
            title="Overdue invoices"
            description="Oldest first. Recording a payment settles the oldest invoice first."
            actions={
              <ButtonLink href="/app/finance/invoices?status=overdue" size="sm">
                All overdue
              </ButtonLink>
            }
          />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Invoice</TH>
                  <TH>Resident</TH>
                  <TH>Due</TH>
                  <TH numeric>Outstanding</TH>
                </TR>
              </THead>
              <TBody>
                {overdue.rows.length === 0 ? (
                  <TableEmpty colSpan={4}>
                    Nothing overdue — every issued invoice is inside its due date.
                  </TableEmpty>
                ) : (
                  overdue.rows.map((invoice) => (
                    <TR key={invoice.id}>
                      <TD>
                        <Link
                          href={`/app/finance/invoices/${invoice.id}`}
                          className="font-medium text-brand-text hover:underline"
                        >
                          {invoice.number}
                        </Link>
                      </TD>
                      <TD>
                        {invoice.residentName}
                        <span className="block text-[0.75rem] text-ink-subtle">
                          {invoice.residentCode}
                        </span>
                      </TD>
                      <TD>
                        {formatIsoDate(invoice.dueDate)}
                        <span className="block text-[0.75rem] text-danger">
                          {relativeDays(today, invoice.dueDate)}
                        </span>
                      </TD>
                      <TD numeric>{formatPaise(invoice.outstandingPaise)}</TD>
                    </TR>
                  ))
                )}
              </TBody>
            </Table>
          </TableWrap>
          {overdue.sumOutstanding > 0 ? (
            <div className="border-t border-line px-4 py-2.5 text-[0.75rem] text-ink-muted sm:px-5">
              {formatPaise(overdue.sumOutstanding)} overdue in total across this property.
            </div>
          ) : null}
        </Card>
      ) : null}

      {!canSeeFinance && !canSeeResidents ? (
        <Card>
          <CardBody>
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle" aria-hidden="true" />
              <p className="text-[0.8125rem] text-ink-muted">
                Your role shows the work assigned to you. Rent, resident documents and reports are
                not part of this view.
              </p>
            </div>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
