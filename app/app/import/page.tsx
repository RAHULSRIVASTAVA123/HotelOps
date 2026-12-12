import Link from "next/link";
import { Download, Upload } from "lucide-react";

import { ImportUploadForm } from "@/components/forms/ops-forms";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { IMPORT_COLUMNS, listImports } from "@/lib/services/imports";
import { getProperty } from "@/lib/services/properties";

export const metadata = { title: "Import data" };

export default async function ImportPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (!hasPerm(ctx, "import:run")) {
    return (
      <EmptyState
        title="Importing is not part of your role"
        description="Ask an owner or administrator to bring the register across."
      />
    );
  }

  const propertyId = actor.activePropertyId;
  if (!propertyId) {
    return <EmptyState title="No property selected" description="Choose a property first." />;
  }

  const [property, imports] = await Promise.all([
    getProperty(ctx, propertyId),
    listImports(ctx),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administration"
        title="Import your register"
        description="Bring residents and their opening balances across from a spreadsheet. The file is checked first and nothing is written until you say so."
        actions={
          <ButtonLink href="/api/exports/import-template" variant="secondary">
            <Download className="h-4 w-4" aria-hidden="true" />
            Download template
          </ButtonLink>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
        <Card>
          <CardHeader
            title="Upload a file"
            description={`Residents will be created at ${property.name}.`}
          />
          <CardBody>
            <ImportUploadForm propertyId={propertyId} />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Columns" description="Headers are matched loosely: “Monthly Rent (₹)” and “monthly_rent” are the same column." />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Column</TH>
                  <TH>Required</TH>
                  <TH>Notes</TH>
                </TR>
              </THead>
              <TBody>
                {IMPORT_COLUMNS.map((column) => (
                  <TR key={column.key}>
                    <TD className="font-mono text-[0.75rem]">{column.label}</TD>
                    <TD>
                      {column.required ? (
                        <Badge tone="warning">Required</Badge>
                      ) : (
                        <span className="text-ink-subtle">Optional</span>
                      )}
                    </TD>
                    <TD className="text-[0.8125rem] text-ink-muted">{column.hint}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
          <CardBody className="border-t border-line text-[0.8125rem] text-ink-muted">
            A row with <span className="font-mono text-[0.75rem]">room_code</span> and{" "}
            <span className="font-mono text-[0.75rem]">bed_label</span> is allocated and checked in
            as part of the import, provided that bed is free. Opening balances start the resident&apos;s
            statement with the note you give, so the figure can always be traced back.
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Previous imports"
          description="Uploading the same file again is recognised rather than repeated."
        />
        {imports.length === 0 ? (
          <EmptyState
            icon={<Upload className="h-4 w-4" aria-hidden="true" />}
            title="No imports yet"
            description="Start with the template, fill in a few rows, and check the result before applying."
          />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>File</TH>
                  <TH>Property</TH>
                  <TH>Uploaded</TH>
                  <TH numeric>Rows</TH>
                  <TH numeric>Imported</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {imports.map((row) => (
                  <TR key={row.record.id}>
                    <TD>
                      <Link
                        href={`/app/import/${row.record.id}`}
                        className="font-medium text-brand-text hover:underline"
                      >
                        {row.record.fileName}
                      </Link>
                      <span className="block text-[0.75rem] text-ink-subtle">
                        {row.createdByName ?? "—"}
                      </span>
                    </TD>
                    <TD>{row.propertyName}</TD>
                    <TD>{formatDateTime(row.record.createdAt, actor.org.timezone)}</TD>
                    <TD numeric>
                      {row.record.rowsTotal}
                      <span className="block text-[0.75rem] text-ink-subtle">
                        {row.record.rowsInvalid} invalid
                      </span>
                    </TD>
                    <TD numeric>{row.record.rowsImported}</TD>
                    <TD>
                      <Badge
                        tone={
                          row.record.status === "applied"
                            ? "success"
                            : row.record.status === "staged"
                              ? "info"
                              : "neutral"
                        }
                      >
                        {row.record.status}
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
