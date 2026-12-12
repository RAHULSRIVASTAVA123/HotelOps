import { MarkNoticeReadForm } from "@/components/forms/portal-forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { requireResident } from "@/lib/auth/portal";
import { formatDateTime } from "@/lib/domain/dates";
import { listResidentNotifications } from "@/lib/services/notifications";

export const metadata = { title: "Notices" };

export default async function PortalNoticesPage() {
  const { ctx, detail, timezone } = await requireResident();
  const notices = await listResidentNotifications(ctx, detail.resident.id);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Communication"
        title="Notices"
        description="Announcements from the office and reminders about your dues."
      />

      {notices.length === 0 ? (
        <Card>
          <EmptyState
            title="Nothing yet"
            description="Notices about water, maintenance windows and fees will appear here."
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {notices.map((notice) => (
            <Card key={notice.id}>
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    {notice.subject}
                    {!notice.readAt ? <Badge tone="info">New</Badge> : null}
                  </span>
                }
                description={formatDateTime(notice.sentAt ?? notice.createdAt, timezone)}
                actions={!notice.readAt ? <MarkNoticeReadForm notificationId={notice.id} /> : null}
              />
              <div className="px-4 pb-4 sm:px-5">
                <p className="whitespace-pre-wrap text-[0.8125rem] text-ink-muted">{notice.body}</p>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
