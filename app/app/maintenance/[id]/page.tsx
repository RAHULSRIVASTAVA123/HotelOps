import Link from "next/link";
import { notFound } from "next/navigation";

import { AssignTicketForm, TicketStatusForm } from "@/components/forms/ops-forms";
import { Badge, PriorityBadge, TicketStatusBadge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import {
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  DescriptionList,
  PageHeader,
} from "@/components/ui/surface";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { TICKET_CATEGORY_LABELS, TICKET_SLA_HOURS } from "@/lib/domain/enums";
import { isAppError } from "@/lib/errors";
import { listAssignableStaff } from "@/lib/services/accounts";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { getTicketDetail } from "@/lib/services/tickets";

export const metadata = { title: "Ticket" };

export default async function TicketDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireMember();
  const { id } = await params;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  let detail;
  try {
    detail = await getTicketDetail(ctx, id);
  } catch (error) {
    if (isAppError(error) && (error.code === "not_found" || error.code === "forbidden")) notFound();
    throw error;
  }

  const { ticket } = detail;
  const staff = hasPerm(ctx, "ticket:assign") ? await listAssignableStaff(ctx) : [];
  const canUpdate = hasPerm(ctx, "ticket:update");
  const canClose = hasPerm(ctx, "ticket:close");
  // ctx.now is the request's clock, which keeps this page a pure render of it.
  const overdue =
    ticket.slaDueAt !== null &&
    ticket.slaDueAt.getTime() < ctx.now.getTime() &&
    !["resolved", "closed"].includes(ticket.status);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${ticket.number} · ${detail.propertyName}`}
        title={ticket.title}
        description={`${TICKET_CATEGORY_LABELS[ticket.category]}${detail.roomCode ? ` · room ${detail.roomCode}` : ""}`}
        meta={
          <>
            <TicketStatusBadge status={ticket.status} />
            <PriorityBadge priority={ticket.priority} />
            {overdue ? <Badge tone="danger">Past response target</Badge> : null}
            {ticket.reopenCount > 0 ? (
              <Badge tone="warning">Reopened ×{ticket.reopenCount}</Badge>
            ) : null}
          </>
        }
        actions={
          <>
            {hasPerm(ctx, "ticket:assign") && ticket.status !== "closed" ? (
              <Modal trigger="Assign" triggerSize="md" title="Assign this job" width="sm">
                <AssignTicketForm
                  ticketId={ticket.id}
                  staff={staff}
                  currentAssignee={ticket.assignedTo}
                  currentPriority={ticket.priority}
                />
              </Modal>
            ) : null}

            {canUpdate && (ticket.status === "assigned" || ticket.status === "open" || ticket.status === "reopened") ? (
              <Modal trigger="Start work" triggerSize="md" title="Mark as in progress" width="sm">
                <TicketStatusForm ticketId={ticket.id} status="in_progress" label="Mark in progress" />
              </Modal>
            ) : null}

            {canUpdate && ticket.status !== "resolved" && ticket.status !== "closed" ? (
              <Modal
                trigger="Resolve"
                triggerVariant="primary"
                triggerSize="md"
                title="Resolve this issue"
                width="sm"
              >
                <TicketStatusForm ticketId={ticket.id} status="resolved" label="Mark resolved" />
              </Modal>
            ) : null}

            {canUpdate && (ticket.status === "resolved" || ticket.status === "closed") ? (
              <Modal trigger="Reopen" triggerSize="md" title="Reopen this issue" width="sm">
                <TicketStatusForm
                  ticketId={ticket.id}
                  status="reopened"
                  label="Reopen"
                  variant="secondary"
                />
              </Modal>
            ) : null}

            {canClose && ticket.status === "resolved" ? (
              <Modal trigger="Close" triggerSize="md" title="Close this ticket" width="sm">
                <TicketStatusForm
                  ticketId={ticket.id}
                  status="closed"
                  label="Close ticket"
                  variant="secondary"
                />
              </Modal>
            ) : null}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="What was reported" />
          <CardBody>
            <p className="whitespace-pre-wrap text-[0.9375rem] leading-relaxed text-ink">
              {ticket.description}
            </p>
            {ticket.resolutionNote ? (
              <div className="mt-4 rounded-md border border-success-border bg-success-soft px-3 py-2.5">
                <p className="text-[0.75rem] font-semibold uppercase tracking-wide text-success">
                  Resolution
                </p>
                <p className="mt-1 whitespace-pre-wrap text-[0.8125rem] text-ink">
                  {ticket.resolutionNote}
                </p>
              </div>
            ) : null}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Details" />
          <CardBody>
            <DescriptionList className="sm:grid-cols-1">
              <DescriptionItem label="Raised">
                {formatDateTime(ticket.createdAt, actor.org.timezone)}
              </DescriptionItem>
              <DescriptionItem label="Raised for">
                {detail.residentName ? (
                  <Link
                    href={`/app/residents/${ticket.residentId}`}
                    className="text-brand-text hover:underline"
                  >
                    {detail.residentName} ({detail.residentCode})
                  </Link>
                ) : (
                  "Common area"
                )}
              </DescriptionItem>
              <DescriptionItem label="Assigned to">
                {detail.assigneeName ?? "Nobody yet"}
                {ticket.assignedTeam ? ` · ${ticket.assignedTeam}` : ""}
              </DescriptionItem>
              <DescriptionItem label="Response target">
                {ticket.slaDueAt ? formatDateTime(ticket.slaDueAt, actor.org.timezone) : "—"}
                <span className="block text-[0.75rem] text-ink-subtle">
                  {TICKET_SLA_HOURS[ticket.priority]} hours for {ticket.priority} priority
                </span>
              </DescriptionItem>
              {ticket.resolvedAt ? (
                <DescriptionItem label="Resolved">
                  {formatDateTime(ticket.resolvedAt, actor.org.timezone)}
                </DescriptionItem>
              ) : null}
              {ticket.closedAt ? (
                <DescriptionItem label="Closed">
                  {formatDateTime(ticket.closedAt, actor.org.timezone)}
                </DescriptionItem>
              ) : null}
            </DescriptionList>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="History"
          description="Every step is kept, including reopenings — nothing is deleted."
        />
        <ol className="divide-y divide-[var(--border)]">
          {detail.events.map((event) => (
            <li key={event.id} className="px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[0.8125rem] font-medium capitalize text-ink">
                  {event.type.replace(/_/g, " ")}
                </span>
                {event.fromStatus && event.toStatus ? (
                  <span className="text-[0.75rem] text-ink-subtle">
                    {event.fromStatus.replace(/_/g, " ")} → {event.toStatus.replace(/_/g, " ")}
                  </span>
                ) : null}
              </div>
              {event.note ? (
                <p className="mt-1 whitespace-pre-wrap text-[0.8125rem] text-ink-muted">
                  {event.note}
                </p>
              ) : null}
              <p className="mt-1 text-[0.75rem] text-ink-subtle">
                {formatDateTime(event.occurredAt, actor.org.timezone)}
                {event.actorLabel ? ` · ${event.actorLabel}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
