import { AccountStatusForm, RevokeGrantForm, SupportGrantForm } from "@/components/forms/platform-forms";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireActor } from "@/lib/auth/context";
import { permissionsForRole } from "@/lib/auth/permissions";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { ORG_MODE_LABELS, type OrgMode } from "@/lib/domain/enums";
import { serviceContext } from "@/lib/services/context";
import { listPlatformOrganisations } from "@/lib/services/subscriptions";
import { listSupportGrants } from "@/lib/services/support";

export const metadata = { title: "Platform accounts" };

export default async function PlatformPage() {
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

  const [accounts, grants] = await Promise.all([
    listPlatformOrganisations(ctx),
    listSupportGrants(ctx, undefined, { liveOnly: true }),
  ]);

  const liveGrants = grants;
  const totalBeds = accounts.reduce((total, row) => total + row.bedsUsed, 0);
  const trialing = accounts.filter((row) => row.status === "trialing").length;
  const atRisk = accounts.filter((row) => row.status === "grace" || row.status === "suspended");

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Platform"
        title="Accounts"
        description="Account metadata and plan state. Resident records are not shown here; reaching them needs a named, time-limited grant."
      />

      <StatGrid>
        <StatTile label="Organisations" value={accounts.length} />
        <StatTile label="Beds under management" value={totalBeds} />
        <StatTile label="On trial" value={trialing} tone={trialing > 0 ? "info" : "neutral"} />
        <StatTile
          label="Needing attention"
          value={atRisk.length}
          tone={atRisk.length > 0 ? "warning" : "success"}
          caption="In grace or suspended"
        />
      </StatGrid>

      <Card>
        <CardHeader title="All accounts" description="Newest first." />
        {accounts.length === 0 ? (
          <EmptyState title="No organisations yet" description="New sign-ups will appear here." />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Organisation</TH>
                  <TH>Plan</TH>
                  <TH numeric>Beds</TH>
                  <TH numeric>Properties</TH>
                  <TH numeric>Residents</TH>
                  <TH>Status</TH>
                  <TH>
                    <span className="sr-only">Actions</span>
                  </TH>
                </TR>
              </THead>
              <TBody>
                {accounts.map((account) => (
                  <TR key={account.orgId}>
                    <TD>
                      <span className="font-medium text-ink">{account.name}</span>
                      <span className="block text-[0.75rem] text-ink-subtle">
                        {ORG_MODE_LABELS[account.mode as OrgMode] ?? account.mode} ·{" "}
                        {formatDateTime(account.createdAt, "Asia/Kolkata")}
                        {account.isDemo ? " · demo" : ""}
                      </span>
                    </TD>
                    <TD>{account.planName}</TD>
                    <TD numeric>
                      {account.bedsUsed}
                      <span className="block text-[0.75rem] text-ink-subtle">
                        of {account.bedQuota}
                      </span>
                    </TD>
                    <TD numeric>{account.propertiesUsed}</TD>
                    <TD numeric>{account.residentsActive}</TD>
                    <TD>
                      <Badge
                        tone={
                          account.status === "active"
                            ? "success"
                            : account.status === "trialing"
                              ? "info"
                              : account.status === "grace"
                                ? "warning"
                                : "danger"
                        }
                      >
                        {account.status}
                      </Badge>
                    </TD>
                    <TD>
                      <div className="flex flex-wrap gap-1.5">
                        <Modal
                          trigger="Status"
                          triggerSize="sm"
                          title={`${account.name} — subscription status`}
                          width="sm"
                        >
                          <AccountStatusForm orgId={account.orgId} current={account.status} />
                        </Modal>
                        <Modal
                          trigger="Support access"
                          triggerSize="sm"
                          triggerVariant="ghost"
                          title={`Access ${account.name}`}
                          width="sm"
                        >
                          <SupportGrantForm orgId={account.orgId} name={account.name} />
                        </Modal>
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Support access grants"
          description="Who can currently reach a customer's data, and why."
        />
        {liveGrants.length === 0 ? (
          <CardBody className="text-[0.8125rem] text-ink-muted">
            No operator currently holds access to any customer account.
          </CardBody>
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Organisation</TH>
                  <TH>Operator</TH>
                  <TH>Reason</TH>
                  <TH>Expires</TH>
                  <TH>
                    <span className="sr-only">Actions</span>
                  </TH>
                </TR>
              </THead>
              <TBody>
                {liveGrants.map((row) => (
                  <TR key={row.grant.id}>
                    <TD>{row.organisationName}</TD>
                    <TD>{row.operatorName}</TD>
                    <TD className="max-w-md text-ink-muted">{row.grant.reason}</TD>
                    <TD>{formatDateTime(row.grant.expiresAt, "Asia/Kolkata")}</TD>
                    <TD>
                      <RevokeGrantForm grantId={row.grant.id} />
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
