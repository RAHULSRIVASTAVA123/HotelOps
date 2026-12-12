import { notFound } from "next/navigation";

import { TicketStatusForm } from "@/components/forms/ops-forms";
import { Badge, PriorityBadge, TicketStatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/surface";
import { requireResident } from "@/lib/auth/portal";
import { formatDateTime } from "@/lib/domain/dates";
import { TICKET_CATEGORY_LABELS } from "@/lib/domain/enums";
import { isAppError } from "@/lib/errors";
import { getTicketDetail } from "@/lib/services/tickets";

export const metadata = { title: "Complaint" };

export default async function PortalComplaintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { ctx, detail: residentDetail, timezone } = await requireResident();
  const { id } = await params;

  let detail;
  try {
    detail = await getTicketDetail(ctx, id);
  } catch (error) {
    if (isAppError(error) && (error.code === "not_found" || error.code === "forbidden")) notFound();
    throw error;
  }

  if (detail.ticket.residentId !== residentDetail.resident.id) notFound();
  const { ticket } = detail;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${ticket.number} · ${TICKET_CATEGORY_LABELS[ticket.category]}`}
        title={ticket.title}
        meta={
          <>
            <TicketStatusBadge status={ticket.status} />
            <PriorityBadge priority={ticket.priority} />
            {ticket.reopenCount > 0 ? (
              <Badge tone="warning">Reopened ×{ticket.reopenCount}</Badge>
            ) : null}
          </>
        }
        actions={
          <>
            <ButtonLink href="/portal/complaints">Back</ButtonLink>
            {ticket.status === "resolved" || ticket.status === "closed" ? (
              <Modal
                trigger="It is not fixed"
                triggerVariant="secondary"
                triggerSize="md"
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
          </>
        }
      />

      <Card>
        <CardHeader title="What you reported" />
        <CardBody>
          <p className="whitespace-pre-wrap text-[0.9375rem] leading-relaxed text-ink">
            {ticket.description}
          </p>
          {ticket.resolutionNote ? (
            <div className="mt-4 rounded-md border border-success-border bg-success-soft px-3 py-2.5">
              <p className="text-[0.75rem] font-semibold uppercase tracking-wide text-success">
                What was done
              </p>
              <p className="mt-1 whitespace-pre-wrap text-[0.8125rem] text-ink">
                {ticket.resolutionNote}
              </p>
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="History" />
        <ol className="divide-y divide-[var(--border)]">
          {detail.events.map((event) => (
            <li key={event.id} className="px-4 py-3">
              <p className="text-[0.8125rem] font-medium capitalize text-ink">
                {event.type.replace(/_/g, " ")}
              </p>
              {event.note ? (
                <p className="mt-0.5 whitespace-pre-wrap text-[0.8125rem] text-ink-muted">
                  {event.note}
                </p>
              ) : null}
              <p className="mt-0.5 text-[0.75rem] text-ink-subtle">
                {formatDateTime(event.occurredAt, timezone)}
                {event.actorLabel ? ` · ${event.actorLabel}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
