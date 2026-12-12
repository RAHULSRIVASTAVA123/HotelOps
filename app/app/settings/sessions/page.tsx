import { and, desc, eq, isNull } from "drizzle-orm";

import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import {
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  DescriptionList,
  PageHeader,
} from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { RevokeSessionsButton } from "@/components/session-controls";
import { requireActor } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { sessions } from "@/lib/db/schema";
import { formatDateTime } from "@/lib/domain/dates";
import { ROLE_LABELS } from "@/lib/domain/enums";

export const metadata = { title: "Your account" };

export default async function SessionsPage() {
  const actor = await requireActor();
  const db = await getDb();

  const rows = await db
    .select({
      id: sessions.id,
      userAgent: sessions.userAgent,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, actor.user.id), isNull(sessions.revokedAt)))
    .orderBy(desc(sessions.createdAt));

  const timezone = actor.org?.timezone ?? "Asia/Kolkata";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Settings"
        title="Your account"
        description="Where this account is signed in. Ending a session takes effect immediately on that device."
        actions={<ButtonLink href="/app/settings">Back to settings</ButtonLink>}
      />

      <Card>
        <CardHeader title="Account" />
        <CardBody>
          <DescriptionList>
            <DescriptionItem label="Name">{actor.user.name}</DescriptionItem>
            <DescriptionItem label="Email">{actor.user.email}</DescriptionItem>
            <DescriptionItem label="Phone">{actor.user.phone ?? "—"}</DescriptionItem>
            <DescriptionItem label="Roles">
              {actor.memberships
                .map((membership) => `${ROLE_LABELS[membership.role]} · ${membership.orgName}`)
                .join(", ")}
            </DescriptionItem>
          </DescriptionList>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={`${rows.length} active session${rows.length === 1 ? "" : "s"}`}
          description="A session lasts two weeks unless it is ended sooner."
          actions={rows.length > 1 ? <RevokeSessionsButton /> : null}
        />
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Device</TH>
                <TH>Signed in</TH>
                <TH>Last seen</TH>
                <TH>Expires</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((row) => (
                <TR key={row.id}>
                  <TD className="max-w-md">
                    <span className="block truncate text-[0.8125rem] text-ink">
                      {row.userAgent ?? "Unknown device"}
                    </span>
                    {row.id === actor.sessionId ? (
                      <Badge tone="brand" className="mt-1">
                        This device
                      </Badge>
                    ) : null}
                  </TD>
                  <TD>{formatDateTime(row.createdAt, timezone)}</TD>
                  <TD>{row.lastSeenAt ? formatDateTime(row.lastSeenAt, timezone) : "—"}</TD>
                  <TD>{formatDateTime(row.expiresAt, timezone)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      </Card>
    </div>
  );
}
