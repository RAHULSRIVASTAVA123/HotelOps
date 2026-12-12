import { notFound } from "next/navigation";

import { SupportReplyForm, SupportStatusForm } from "@/components/forms/ops-forms";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/surface";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { SUPPORT_CASE_STATUS_LABELS } from "@/lib/domain/enums";
import { isAppError } from "@/lib/errors";
import { actorFromSession, serviceContext } from "@/lib/services/context";
import { getSupportCaseDetail } from "@/lib/services/support";

export const metadata = { title: "Support case" };

export default async function SupportCasePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireMember();
  const { id } = await params;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  let detail;
  try {
    detail = await getSupportCaseDetail(ctx, id);
  } catch (error) {
    if (isAppError(error) && (error.code === "not_found" || error.code === "forbidden")) notFound();
    throw error;
  }

  const { supportCase, messages } = detail;
  const closed = supportCase.status === "closed" || supportCase.status === "resolved";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${supportCase.number} · ${detail.organisationName}`}
        title={supportCase.subject}
        description={`Opened ${formatDateTime(supportCase.createdAt, actor.org.timezone)}`}
        meta={
          <Badge tone={closed ? "success" : supportCase.status === "waiting" ? "warning" : "info"}>
            {SUPPORT_CASE_STATUS_LABELS[supportCase.status]}
          </Badge>
        }
        actions={<ButtonLink href="/app/support">Back to support</ButtonLink>}
      />

      <Card>
        <CardHeader title="Conversation" />
        <ul className="divide-y divide-[var(--border)]">
          {messages.map((message) => (
            <li key={message.id} className="px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[0.8125rem] font-medium text-ink">{message.authorLabel}</p>
                <p className="text-[0.75rem] text-ink-subtle">
                  {formatDateTime(message.createdAt, actor.org.timezone)}
                </p>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[0.8125rem] text-ink-muted">
                {message.body}
              </p>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader title="Reply" />
        <CardBody className="space-y-4">
          <SupportReplyForm caseId={supportCase.id} />
          {!closed ? (
            <div className="border-t border-line pt-4">
              <SupportStatusForm
                caseId={supportCase.id}
                statuses={[{ value: "closed", label: "Close this case" }]}
              />
            </div>
          ) : null}
        </CardBody>
      </Card>
    </div>
  );
}
