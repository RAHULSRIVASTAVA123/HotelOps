import { FileText } from "lucide-react";

import { AgreementForm, DocumentUploadForm } from "@/components/forms/resident-forms";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import {
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  PageHeader,
} from "@/components/ui/surface";
import { requireResident } from "@/lib/auth/portal";
import { formatDateTime, formatIsoDate } from "@/lib/domain/dates";
import { DOCUMENT_KIND_LABELS } from "@/lib/domain/enums";
import { listResidentDocuments } from "@/lib/services/residents";

export const metadata = { title: "Documents" };

export default async function PortalDocumentsPage() {
  const { ctx, detail, timezone } = await requireResident();
  const resident = detail.resident;
  const documents = await listResidentDocuments(ctx, resident.id);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Your records"
        title="Documents and profile"
        description="What we hold about you. Documents are visible to you and to authorised staff only, and every view by staff is written to the audit trail."
        actions={
          <Modal
            trigger="Upload a document"
            triggerVariant="primary"
            triggerSize="md"
            title="Upload a document"
            width="sm"
          >
            <DocumentUploadForm residentId={resident.id} />
          </Modal>
        }
      />

      <Card>
        <CardHeader title="Your documents" />
        {documents.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-4 w-4" aria-hidden="true" />}
            title="Nothing uploaded"
            description="If the office has asked for an identity proof, you can upload it here."
          />
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {documents.map((document) => (
              <li
                key={document.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
              >
                <div className="min-w-0">
                  <a
                    href={`/api/documents/${document.id}`}
                    className="block truncate text-[0.8125rem] font-medium text-brand-text hover:underline"
                  >
                    {document.fileName}
                  </a>
                  <p className="text-[0.75rem] text-ink-subtle">
                    {DOCUMENT_KIND_LABELS[document.kind]} · {Math.round(document.sizeBytes / 1024)}{" "}
                    KB · uploaded {formatDateTime(document.createdAt, timezone)}
                  </p>
                </div>
                <Badge
                  tone={
                    document.verificationStatus === "verified"
                      ? "success"
                      : document.verificationStatus === "failed"
                        ? "danger"
                        : "info"
                  }
                >
                  {document.verificationStatus}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Your details" description="Ask the office to correct anything that is wrong." />
        <CardBody>
          <DescriptionList>
            <DescriptionItem label="Name">{resident.name}</DescriptionItem>
            <DescriptionItem label="Resident code">{resident.code}</DescriptionItem>
            <DescriptionItem label="Phone">{resident.phone}</DescriptionItem>
            <DescriptionItem label="Email">{resident.email ?? "—"}</DescriptionItem>
            <DescriptionItem label="Room">
              {detail.roomCode ? `${detail.roomCode}-${detail.bedLabel}` : "Not allocated"}
            </DescriptionItem>
            <DescriptionItem label="In residence since">
              {resident.joinedAt ? formatIsoDate(resident.joinedAt) : "—"}
            </DescriptionItem>
            <DescriptionItem label="Emergency contact" wide>
              {resident.emergencyContactName
                ? `${resident.emergencyContactName} · ${resident.emergencyContactPhone ?? ""} · ${resident.emergencyContactRelation ?? ""}`
                : "Not recorded"}
            </DescriptionItem>
          </DescriptionList>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Agreement" />
        <CardBody>
          {resident.agreementAcceptedAt ? (
            <p className="text-[0.8125rem] text-ink-muted">
              Accepted on {formatDateTime(resident.agreementAcceptedAt, timezone)}.
            </p>
          ) : (
            <AgreementForm residentId={resident.id} />
          )}
        </CardBody>
      </Card>
    </div>
  );
}
