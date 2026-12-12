import { ShieldCheck, UserPlus } from "lucide-react";

import { ConfirmActionForm } from "@/components/forms/common";
import { StaffInviteForm } from "@/components/forms/ops-forms";
import { Badge, RoleBadge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { revokeStaffAction } from "@/lib/actions/operations";
import { requireMember } from "@/lib/auth/context";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { ROLE_LABELS } from "@/lib/domain/enums";
import { listStaff } from "@/lib/services/accounts";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";

export const metadata = { title: "Staff & access" };

export default async function StaffPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (!hasPerm(ctx, "staff:read")) {
    return (
      <EmptyState
        title="Staff access is not part of your role"
        description="Ask an owner if you need to manage who can sign in."
      />
    );
  }

  const staff = await listStaff(ctx);
  const canManage = hasPerm(ctx, "staff:manage");
  const active = staff.filter((member) => !member.revokedAt);
  const revoked = staff.filter((member) => member.revokedAt);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administration"
        title="Staff & access"
        description="Everyone signs in as themselves — there are no shared logins. Revoking access ends their open sessions straight away."
        actions={
          canManage ? (
            <Modal
              trigger={
                <>
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Invite staff
                </>
              }
              triggerVariant="primary"
              triggerSize="md"
              title="Invite a staff member"
              description="They get only the permissions of the role you choose, at the properties you choose."
            >
              <StaffInviteForm
                properties={actor.properties.map((property) => ({
                  id: property.id,
                  name: property.name,
                }))}
              />
            </Modal>
          ) : null
        }
      />

      <Card>
        <CardHeader title={`${active.length} with access`} />
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Role</TH>
                <TH>Properties</TH>
                <TH>Last signed in</TH>
                <TH>
                  <span className="sr-only">Actions</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {active.map((member) => (
                <TR key={member.membershipId}>
                  <TD>
                    <span className="font-medium text-ink">{member.name}</span>
                    <span className="block text-[0.75rem] text-ink-subtle">{member.email}</span>
                  </TD>
                  <TD>
                    <RoleBadge role={member.role} />
                  </TD>
                  <TD>
                    {member.allProperties ? (
                      <Badge tone="brand">All properties</Badge>
                    ) : (
                      <span className="text-[0.8125rem] text-ink-muted">
                        {member.propertyIds
                          .map(
                            (propertyId) =>
                              actor.properties.find((property) => property.id === propertyId)
                                ?.name ?? "—",
                          )
                          .join(", ") || "None"}
                      </span>
                    )}
                  </TD>
                  <TD>
                    {member.lastLoginAt
                      ? formatDateTime(member.lastLoginAt, actor.org.timezone)
                      : "Not yet"}
                  </TD>
                  <TD>
                    {canManage && member.userId !== actor.user.id ? (
                      <Modal
                        trigger="Revoke"
                        triggerSize="sm"
                        triggerVariant="ghost"
                        title={`Revoke access for ${member.name}`}
                        width="sm"
                      >
                        <ConfirmActionForm
                          action={revokeStaffAction}
                          values={{ membershipId: member.membershipId }}
                          label="Revoke access"
                          variant="danger"
                          reasonLabel="Reason"
                          reasonPlaceholder="Left the organisation"
                          description="Their sessions end immediately and they can no longer sign in. The record of what they did is kept."
                        />
                      </Modal>
                    ) : member.userId === actor.user.id ? (
                      <span className="text-[0.75rem] text-ink-subtle">You</span>
                    ) : null}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      </Card>

      {revoked.length > 0 ? (
        <Card>
          <CardHeader title={`${revoked.length} revoked`} description="Kept for the audit trail." />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Name</TH>
                  <TH>Role</TH>
                  <TH>Revoked</TH>
                </TR>
              </THead>
              <TBody>
                {revoked.map((member) => (
                  <TR key={member.membershipId}>
                    <TD>
                      {member.name}
                      <span className="block text-[0.75rem] text-ink-subtle">{member.email}</span>
                    </TD>
                    <TD>
                      <RoleBadge role={member.role} />
                    </TD>
                    <TD>
                      {member.revokedAt
                        ? formatDateTime(member.revokedAt, actor.org.timezone)
                        : "—"}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </Card>
      ) : null}

      <Card>
        <CardHeader
          title="What each role can do"
          description="Access is denied by default; a role holds exactly what is listed here, and the same check runs on screens, exports and API routes."
        />
        <CardBody>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {(["owner", "hostel_admin", "accountant", "warden", "maintenance", "housekeeping"] as const).map(
              (role) => (
                <div key={role} className="rounded-md border border-line bg-surface-subtle p-3">
                  <p className="flex items-center gap-2 text-[0.8125rem] font-semibold text-ink">
                    <ShieldCheck className="h-3.5 w-3.5 text-ink-subtle" aria-hidden="true" />
                    {ROLE_LABELS[role]}
                  </p>
                  <p className="mt-1 text-[0.75rem] text-ink-muted">
                    {ROLE_PERMISSIONS[role].length} permissions
                  </p>
                  <ul className="mt-2 flex flex-wrap gap-1">
                    {ROLE_PERMISSIONS[role].slice(0, 8).map((permission) => (
                      <li
                        key={permission}
                        className="rounded bg-surface px-1.5 py-0.5 text-[0.6875rem] text-ink-muted"
                      >
                        {permission}
                      </li>
                    ))}
                    {ROLE_PERMISSIONS[role].length > 8 ? (
                      <li className="px-1 py-0.5 text-[0.6875rem] text-ink-subtle">
                        +{ROLE_PERMISSIONS[role].length - 8} more
                      </li>
                    ) : null}
                  </ul>
                </div>
              ),
            )}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
