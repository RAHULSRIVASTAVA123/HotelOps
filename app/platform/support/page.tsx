import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireActor } from "@/lib/auth/context";
import { permissionsForRole } from "@/lib/auth/permissions";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { SUPPORT_CASE_STATUS_LABELS } from "@/lib/domain/enums";
import { serviceContext } from "@/lib/services/context";
import { listSupportCases } from "@/lib/services/support";

export const metadata = { title: "Support queue" };

export default async function PlatformSupportPage() {
  const actor = await requireActor();
  const db = await getDb();

  const ctx = serviceContext(db, {
    userId: actor.user.id,
    label: actor.user.name,
    role: "platform_super_admin",
    orgId: actor.membership?.orgId ?? "",
    permissions: new Set([
      ...permissionsForRole("platform_super_admin"),
      ...permissionsForRole("support_operator"),
    ]),
    propertyIds: [],
    timezone: "Asia/Kolkata",
  });

  const cases = await listSupportCases(ctx, "platform");
  const open = cases.filter(
    (row) => row.supportCase.status !== "closed" && row.supportCase.status !== "resolved",
  );
  const urgent = open.filter(
    (row) => row.supportCase.priority === "high" || row.supportCase.priority === "emergency",
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Platform"
        title="Support queue"
        description="Cases raised by customers. Reading their records needs a separate, time-limited grant from the accounts page."
      />

      <StatGrid>
        <StatTile label="Open cases" value={open.length} />
        <StatTile
          label="High or emergency"
          value={urgent.length}
          tone={urgent.length > 0 ? "danger" : "success"}
        />
        <StatTile label="All time" value={cases.length} />
      </StatGrid>

      <Card>
        <CardHeader title="Cases" description="Newest first." />
        {cases.length === 0 ? (
          <EmptyState title="Nothing in the queue" description="Customer cases will appear here." />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Case</TH>
                  <TH>Organisation</TH>
                  <TH>Raised</TH>
                  <TH>Priority</TH>
                  <TH numeric>Messages</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {cases.map((row) => (
                  <TR key={row.supportCase.id}>
                    <TD className="max-w-sm">
                      <span className="font-medium text-ink">{row.supportCase.subject}</span>
                      <span className="block text-[0.75rem] text-ink-subtle">
                        {row.supportCase.number}
                      </span>
                      <p className="mt-1 line-clamp-2 text-[0.75rem] text-ink-muted">
                        {row.supportCase.body}
                      </p>
                    </TD>
                    <TD>{row.organisationName}</TD>
                    <TD>{formatDateTime(row.supportCase.createdAt, "Asia/Kolkata")}</TD>
                    <TD className="capitalize">{row.supportCase.priority}</TD>
                    <TD numeric>{row.messages}</TD>
                    <TD>
                      <Badge
                        tone={
                          row.supportCase.status === "resolved" ||
                          row.supportCase.status === "closed"
                            ? "success"
                            : row.supportCase.status === "waiting"
                              ? "warning"
                              : "info"
                        }
                      >
                        {SUPPORT_CASE_STATUS_LABELS[row.supportCase.status]}
                      </Badge>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
