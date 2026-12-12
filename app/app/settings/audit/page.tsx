import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listAuditLogs } from "@/lib/services/audit";

export const metadata = { title: "Audit trail" };

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ entity?: string; entityId?: string; action?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (!hasPerm(ctx, "audit:read")) {
    return (
      <EmptyState
        title="The audit trail is not part of your role"
        description="Owners and institution administrators can see it."
      />
    );
  }

  const rows = await listAuditLogs(ctx, {
    entity: params.entity,
    entityId: params.entityId,
    action: params.action,
    propertyIds: actor.properties.map((property) => property.id),
    limit: 100,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Settings"
        title="Audit trail"
        description="Actor, time, action, scope and reason for every important change — including who opened a resident's document. Entries are append-only."
        actions={
          <>
            <ButtonLink href="/app/settings">Back to settings</ButtonLink>
            {params.entity ? <ButtonLink href="/app/settings/audit">Clear filter</ButtonLink> : null}
          </>
        }
      />

      <Card>
        <CardHeader
          title={`${rows.length} most recent entries`}
          description={
            params.entityId
              ? `Filtered to ${params.entity} ${params.entityId.slice(0, 8)}…`
              : "Across every property in your access."
          }
        />
        {rows.length === 0 ? (
          <EmptyState title="Nothing recorded yet" description="Changes will appear here as they happen." />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>When</TH>
                  <TH>Who</TH>
                  <TH>Action</TH>
                  <TH>Record</TH>
                  <TH>Details</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((row) => (
                  <TR key={row.id}>
                    <TD className="whitespace-nowrap">
                      {formatDateTime(row.occurredAt, actor.org.timezone)}
                    </TD>
                    <TD>
                      {row.actorLabel ?? "System"}
                      <span className="block text-[0.75rem] text-ink-subtle">{row.actorRole}</span>
                    </TD>
                    <TD className="font-mono text-[0.75rem]">{row.action}</TD>
                    <TD>
                      {row.entity}
                      {row.entityId ? (
                        <span className="block text-[0.75rem] text-ink-subtle">
                          {row.entityId.slice(0, 8)}…
                        </span>
                      ) : null}
                    </TD>
                    <TD className="max-w-md">
                      {row.reason ? (
                        <p className="text-[0.8125rem] text-ink">{row.reason}</p>
                      ) : null}
                      {row.after ? (
                        <p className="truncate text-[0.75rem] text-ink-subtle">
                          {JSON.stringify(row.after)}
                        </p>
                      ) : null}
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
