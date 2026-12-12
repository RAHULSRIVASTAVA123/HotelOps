import Link from "next/link";
import { Plus, Wrench } from "lucide-react";

import { TicketForm } from "@/components/forms/ops-forms";
import { Badge, PriorityBadge, TicketStatusBadge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { FilterChips } from "@/components/ui/nav";
import { Pagination } from "@/components/ui/pagination";
import { SearchForm } from "@/components/ui/search-form";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableEmpty, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_LABELS,
  type TicketCategory,
  type TicketStatus,
} from "@/lib/domain/enums";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listRoomsWithBeds } from "@/lib/services/inventory";
import { listResidents } from "@/lib/services/residents";
import { listTickets, ticketCounts } from "@/lib/services/tickets";

export const metadata = { title: "Maintenance" };

const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "overdue", label: "Past target" },
  { value: "resolved", label: "Resolved" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "Everything" },
];

export default async function MaintenancePage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    category?: string;
    priority?: string;
    q?: string;
    page?: string;
  }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const propertyId = actor.activePropertyId;
  if (!propertyId) {
    return <EmptyState title="No property selected" description="Choose a property first." />;
  }

  const page = Number(params.page ?? "1") || 1;
  const status = (params.status as TicketStatus | "open" | "overdue" | "all") ?? "open";

  const [tickets, counts] = await Promise.all([
    listTickets(ctx, {
      propertyIds: [propertyId],
      status,
      category: TICKET_CATEGORIES.includes(params.category as TicketCategory)
        ? (params.category as TicketCategory)
        : undefined,
      priority: params.priority as never,
      search: params.q,
      page,
    }),
    ticketCounts(ctx, [propertyId]),
  ]);

  const canRaise = hasPerm(ctx, "ticket:create");
  const residents = canRaise
    ? await listResidents(ctx, { propertyIds: [propertyId], status: "active", pageSize: 100 })
    : null;
  const rooms = canRaise ? await listRoomsWithBeds(ctx, propertyId) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operations"
        title="Maintenance & complaints"
        description={
          hasPerm(ctx, "ticket:read")
            ? "Emergencies first, then whatever is closest to its response target. A resolution needs a note, and a reopened issue keeps its history."
            : "The jobs assigned to you."
        }
        actions={
          canRaise ? (
            <Modal
              trigger={
                <>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Raise an issue
                </>
              }
              triggerVariant="primary"
              triggerSize="md"
              title="Raise a maintenance issue"
            >
              <TicketForm
                propertyId={propertyId}
                residents={residents?.rows.map((resident) => ({
                  id: resident.id,
                  name: resident.name,
                  code: resident.code,
                }))}
                rooms={rooms.map((row) => ({ id: row.room.id, code: row.room.code }))}
              />
            </Modal>
          ) : null
        }
      />

      <StatGrid>
        <StatTile label="Open" value={counts.open} caption="Not yet resolved" />
        <StatTile
          label="Past response target"
          value={counts.overdue}
          tone={counts.overdue > 0 ? "danger" : "success"}
          caption="Breached the priority's target time"
        />
        <StatTile
          label="Emergencies"
          value={counts.emergency}
          tone={counts.emergency > 0 ? "danger" : "neutral"}
          caption="Two-hour target"
        />
        <StatTile
          label="Resolved this week"
          value={counts.resolvedThisWeek}
          tone="success"
          caption={`${counts.unassigned} open job(s) still unassigned`}
        />
      </StatGrid>

      <Card>
        <CardHeader
          title={`${tickets.total} ticket${tickets.total === 1 ? "" : "s"}`}
          actions={
            <SearchForm
              action="/app/maintenance"
              defaultValue={params.q}
              placeholder="Title or number"
              hidden={{ status: params.status, category: params.category }}
            />
          }
        />

        <div className="space-y-2 border-b border-line px-4 py-2.5 sm:px-5">
          <FilterChips
            param="status"
            basePath="/app/maintenance"
            activeValue={params.status ?? "open"}
            options={STATUS_OPTIONS}
          />
          <FilterChips
            param="category"
            basePath="/app/maintenance"
            activeValue={params.category}
            options={[
              { value: "", label: "All categories" },
              ...TICKET_CATEGORIES.map((category) => ({
                value: category,
                label: TICKET_CATEGORY_LABELS[category],
              })),
            ]}
          />
        </div>

        {tickets.rows.length === 0 ? (
          <EmptyState
            icon={<Wrench className="h-4 w-4" aria-hidden="true" />}
            title="Nothing in this view"
            description="Complaints raised by residents and jobs raised by staff both land here."
          />
        ) : (
          <>
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Issue</TH>
                    <TH>Raised by</TH>
                    <TH>Assigned</TH>
                    <TH>Target</TH>
                    <TH>Priority</TH>
                    <TH>Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {tickets.rows.length === 0 ? (
                    <TableEmpty colSpan={6}>Nothing to show.</TableEmpty>
                  ) : (
                    tickets.rows.map((ticket) => (
                      <TR key={ticket.id}>
                        <TD>
                          <Link
                            href={`/app/maintenance/${ticket.id}`}
                            className="font-medium text-brand-text hover:underline"
                          >
                            {ticket.title}
                          </Link>
                          <span className="block text-[0.75rem] text-ink-subtle">
                            {ticket.number} · {TICKET_CATEGORY_LABELS[ticket.category]}
                            {ticket.roomCode ? ` · room ${ticket.roomCode}` : ""}
                          </span>
                        </TD>
                        <TD>
                          {ticket.residentName ? (
                            <Link
                              href={`/app/residents/${ticket.residentId}`}
                              className="text-ink hover:underline"
                            >
                              {ticket.residentName}
                            </Link>
                          ) : (
                            <span className="text-ink-subtle">Staff</span>
                          )}
                        </TD>
                        <TD>
                          {ticket.assigneeName ?? (
                            <span className="text-warning">Unassigned</span>
                          )}
                          {ticket.assignedTeam ? (
                            <span className="block text-[0.75rem] text-ink-subtle">
                              {ticket.assignedTeam}
                            </span>
                          ) : null}
                        </TD>
                        <TD>
                          {ticket.slaDueAt
                            ? formatDateTime(ticket.slaDueAt, actor.org.timezone)
                            : "—"}
                          {ticket.overdue ? (
                            <Badge tone="danger" className="ml-1.5">
                              Past target
                            </Badge>
                          ) : null}
                        </TD>
                        <TD>
                          <PriorityBadge priority={ticket.priority} />
                        </TD>
                        <TD>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <TicketStatusBadge status={ticket.status} />
                            {ticket.reopenCount > 0 ? (
                              <Badge tone="warning">Reopened ×{ticket.reopenCount}</Badge>
                            ) : null}
                          </div>
                        </TD>
                      </TR>
                    ))
                  )}
                </TBody>
              </Table>
            </TableWrap>
            <Pagination
              page={page}
              pageSize={tickets.pageSize}
              total={tickets.total}
              basePath="/app/maintenance"
              params={{ status: params.status, category: params.category, q: params.q }}
            />
          </>
        )}
      </Card>
    </div>
  );
}
