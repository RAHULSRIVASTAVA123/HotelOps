import Link from "next/link";
import { LifeBuoy, Plus } from "lucide-react";

import { SupportCaseForm } from "@/components/forms/ops-forms";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { SUPPORT_CASE_STATUS_LABELS } from "@/lib/domain/enums";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listSupportCases } from "@/lib/services/support";

export const metadata = { title: "Support" };

export default async function SupportPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (!hasPerm(ctx, "support:case_manage")) {
    return (
      <EmptyState
        title="Support cases are not part of your role"
        description="Owners, administrators and accountants can raise a case."
      />
    );
  }

  const cases = await listSupportCases(ctx, "org");

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administration"
        title="Support"
        description="Raise a case and follow the replies. Our team cannot see your data unless you are told otherwise in writing and a time-limited grant is recorded in your audit trail."
        actions={
          <Modal
            trigger={
              <>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Open a case
              </>
            }
            triggerVariant="primary"
            triggerSize="md"
            title="Open a support case"
          >
            <SupportCaseForm />
          </Modal>
        }
      />

      <Card>
        <CardHeader title={`${cases.length} case${cases.length === 1 ? "" : "s"}`} />
        {cases.length === 0 ? (
          <EmptyState
            icon={<LifeBuoy className="h-4 w-4" aria-hidden="true" />}
            title="No cases yet"
            description="If something does not add up, open a case with what you expected and what happened."
          />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Case</TH>
                  <TH>Raised</TH>
                  <TH>Priority</TH>
                  <TH numeric>Messages</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {cases.map((row) => (
                  <TR key={row.supportCase.id}>
                    <TD>
                      <Link
                        href={`/app/support/${row.supportCase.id}`}
                        className="font-medium text-brand-text hover:underline"
                      >
                        {row.supportCase.subject}
                      </Link>
                      <span className="block text-[0.75rem] text-ink-subtle">
                        {row.supportCase.number} · {row.createdByName ?? "—"}
                      </span>
                    </TD>
                    <TD>{formatDateTime(row.supportCase.createdAt, actor.org.timezone)}</TD>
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

      <Card>
        <CardBody className="text-[0.8125rem] text-ink-muted">
          Before raising a case, the{" "}
          <Link href="/app/settings/audit" className="text-brand-text hover:underline">
            audit trail
          </Link>{" "}
          often answers &ldquo;who changed this?&rdquo;, and the{" "}
          <Link href="/app/finance/reconciliation" className="text-brand-text hover:underline">
            reconciliation view
          </Link>{" "}
          answers most questions about money that looks missing.
        </CardBody>
      </Card>
    </div>
  );
}
