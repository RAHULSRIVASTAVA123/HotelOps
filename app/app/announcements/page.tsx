import { BellRing, Megaphone, Send } from "lucide-react";

import { AnnouncementForm, RemindersForm } from "@/components/forms/ops-forms";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { NOTIFICATION_CHANNEL_LABELS } from "@/lib/domain/enums";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listAnnouncements, listDeliveryLog } from "@/lib/services/notifications";
import { getProperty } from "@/lib/services/properties";

export const metadata = { title: "Announcements" };

export default async function AnnouncementsPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const propertyId = actor.activePropertyId;
  if (!propertyId) {
    return <EmptyState title="No property selected" description="Choose a property first." />;
  }

  const canReadDeliveryLog = hasPerm(ctx, "announcement:delivery:read");
  const [property, announcements, log] = await Promise.all([
    getProperty(ctx, propertyId),
    listAnnouncements(ctx),
    canReadDeliveryLog ? listDeliveryLog(ctx, 40) : Promise.resolve([]),
  ]);

  const canSend = hasPerm(ctx, "announcement:manage");

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Communication"
        title="Announcements & reminders"
        description="Notices to residents and staff, with a delivery record for each message so a failure is visible rather than silent."
        actions={
          canSend ? (
            <>
              <Modal
                trigger={
                  <>
                    <BellRing className="h-4 w-4" aria-hidden="true" />
                    Dues reminders
                  </>
                }
                title="Send dues reminders"
                width="sm"
              >
                <RemindersForm propertyId={propertyId} />
              </Modal>
              <Modal
                trigger={
                  <>
                    <Send className="h-4 w-4" aria-hidden="true" />
                    New announcement
                  </>
                }
                triggerVariant="primary"
                triggerSize="md"
                title="New announcement"
              >
                <AnnouncementForm propertyId={propertyId} propertyName={property.name} />
              </Modal>
            </>
          ) : null
        }
      />

      <Card>
        <CardHeader title="Sent and scheduled" />
        {announcements.length === 0 ? (
          <EmptyState
            icon={<Megaphone className="h-4 w-4" aria-hidden="true" />}
            title="Nothing sent yet"
            description="Notices about water, maintenance windows or fee changes go here."
          />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {announcements.map((row) => (
              <li key={row.announcement.id} className="px-4 py-3.5 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{row.announcement.title}</p>
                    <p className="mt-0.5 text-[0.75rem] text-ink-subtle">
                      {row.propertyName ?? "All properties"} ·{" "}
                      {row.announcement.audience.join(", ")} ·{" "}
                      {row.announcement.channels
                        .map((channel) => NOTIFICATION_CHANNEL_LABELS[channel])
                        .join(", ")}{" "}
                      · {row.authorName ?? "System"}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1.5">
                    <Badge tone={row.announcement.status === "sent" ? "success" : "info"}>
                      {row.announcement.status}
                    </Badge>
                    <Badge tone="neutral">{row.delivered} delivered</Badge>
                    {row.queued > 0 ? <Badge tone="info">{row.queued} queued</Badge> : null}
                    {row.failed > 0 ? <Badge tone="danger">{row.failed} failed</Badge> : null}
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-[0.8125rem] text-ink-muted">
                  {row.announcement.body}
                </p>
                <p className="mt-1.5 text-[0.75rem] text-ink-subtle">
                  {row.announcement.sentAt
                    ? `Sent ${formatDateTime(row.announcement.sentAt, actor.org.timezone)}`
                    : `Scheduled for ${formatDateTime(row.announcement.scheduledFor, actor.org.timezone)}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {canReadDeliveryLog ? (
        <Card>
          <CardHeader
            title="Delivery log"
            description="Each message and what happened to it. Email and WhatsApp have no provider connected in this build, so they are recorded as sent through the simulated channel; a missing address is recorded as a failure."
          />
          {log.length === 0 ? (
            <CardBody className="text-[0.8125rem] text-ink-muted">Nothing sent yet.</CardBody>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Recipient</TH>
                    <TH>Subject</TH>
                    <TH>Channel</TH>
                    <TH>Status</TH>
                    <TH>When</TH>
                  </TR>
                </THead>
                <TBody>
                  {log.map((entry) => (
                    <TR key={entry.id}>
                      <TD>{entry.residentName ?? entry.userName ?? "—"}</TD>
                      <TD>
                        {entry.subject}
                        <span className="block text-[0.75rem] text-ink-subtle">{entry.template}</span>
                      </TD>
                      <TD>{NOTIFICATION_CHANNEL_LABELS[entry.channel]}</TD>
                      <TD>
                        <Badge
                          tone={
                            entry.status === "sent"
                              ? "success"
                              : entry.status === "failed"
                                ? "danger"
                                : "info"
                          }
                        >
                          {entry.status}
                        </Badge>
                        {entry.failureReason ? (
                          <span className="block text-[0.75rem] text-danger">
                            {entry.failureReason}
                          </span>
                        ) : null}
                      </TD>
                      <TD>
                        {formatDateTime(entry.sentAt ?? entry.scheduledFor, actor.org.timezone)}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </Card>
      ) : null}
    </div>
  );
}
