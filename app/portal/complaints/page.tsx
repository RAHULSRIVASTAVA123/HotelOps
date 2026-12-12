import Link from "next/link";
import { MessageSquarePlus } from "lucide-react";

import { TicketForm, TicketStatusForm } from "@/components/forms/ops-forms";
import { Badge, PriorityBadge, TicketStatusBadge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { requireResident } from "@/lib/auth/portal";
import { formatDateTime } from "@/lib/domain/dates";
import { TICKET_CATEGORY_LABELS } from "@/lib/domain/enums";
import { listTickets } from "@/lib/services/tickets";

export const metadata = { title: "Complaints" };

export default async function PortalComplaintsPage() {
  const { ctx, detail, timezone } = await requireResident();
  const tickets = await listTickets(ctx, { status: "all", pageSize: 50 });

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Maintenance"
        title="Complaints"
        description="What you have raised, who is responsible and what was done about it. If a problem comes back, reopen it — the history stays."
        actions={
          <Modal
            trigger={
              <>
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                Raise a complaint
              </>
            }
            triggerVariant="primary"
            triggerSize="md"
            title="Raise a complaint"
          >
            <TicketForm
              propertyId={detail.resident.propertyId}
              fixedResidentId={detail.resident.id}
            />
          </Modal>
        }
      />

      {tickets.rows.length === 0 ? (
        <Card>
          <EmptyState
            title="Nothing raised yet"
            description="Anything broken, leaking or not working — raise it here and it reaches the right person with a response target."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {tickets.rows.map((ticket) => (
            <Card key={ticket.id}>
              <CardHeader
                title={ticket.title}
                description={`${ticket.number} · ${TICKET_CATEGORY_LABELS[ticket.category]} · raised ${formatDateTime(ticket.createdAt, timezone)}`}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <PriorityBadge priority={ticket.priority} />
                    <TicketStatusBadge status={ticket.status} />
                    {ticket.reopenCount > 0 ? (
                      <Badge tone="warning">Reopened ×{ticket.reopenCount}</Badge>
                    ) : null}
                  </div>
                }
              />
              <CardBody className="space-y-3">
                <p className="text-[0.8125rem] text-ink-muted">
                  {ticket.assigneeName
                    ? `Assigned to ${ticket.assigneeName}${ticket.assignedTeam ? ` (${ticket.assignedTeam})` : ""}.`
                    : "Not assigned yet — the office has it."}
                  {ticket.slaDueAt
                    ? ` Response target ${formatDateTime(ticket.slaDueAt, timezone)}.`
                    : ""}
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/portal/complaints/${ticket.id}`}
                    className="text-[0.8125rem] font-medium text-brand-text hover:underline"
                  >
                    See the full history
                  </Link>
                  {ticket.status === "resolved" || ticket.status === "closed" ? (
                    <Modal
                      trigger="It is not fixed"
                      triggerSize="sm"
                      title="Reopen this complaint"
                      width="sm"
                    >
                      <TicketStatusForm
                        ticketId={ticket.id}
                        status="reopened"
                        label="Reopen"
                        variant="secondary"
                      />
                    </Modal>
                  ) : null}
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
