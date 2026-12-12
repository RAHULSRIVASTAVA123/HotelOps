import Link from "next/link";
import { notFound } from "next/navigation";

import { ApplyImportForm, DiscardImportForm } from "@/components/forms/ops-forms";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { isAppError } from "@/lib/errors";
import { actorFromSession, serviceContext } from "@/lib/services/context";
import { getImportDetail } from "@/lib/services/imports";

export const metadata = { title: "Import" };

export default async function ImportDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireMember();
  const { id } = await params;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  let detail;
  try {
    detail = await getImportDetail(ctx, id);
  } catch (error) {
    if (isAppError(error) && (error.code === "not_found" || error.code === "forbidden")) notFound();
    throw error;
  }

  const { record, rows } = detail;
  const failures = (record.report as { failures?: { rowNumber: number; reason: string }[] }).failures ?? [];
  const columns = rows.length > 0 ? Object.keys(rows[0].raw) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${detail.propertyName} · ${record.status}`}
        title={record.fileName}
        description={`Uploaded ${formatDateTime(record.createdAt, actor.org.timezone)} by ${detail.createdByName ?? "—"}`}
        actions={<ButtonLink href="/app/import">Back to imports</ButtonLink>}
      />

      <StatGrid>
        <StatTile label="Rows in file" value={record.rowsTotal} />
        <StatTile label="Ready to import" value={record.rowsValid} tone="success" />
        <StatTile
          label="Need fixing"
          value={record.rowsInvalid}
          tone={record.rowsInvalid > 0 ? "danger" : "neutral"}
        />
        <StatTile
          label="Imported"
          value={record.rowsImported}
          caption={record.appliedAt ? formatDateTime(record.appliedAt, actor.org.timezone) : "Not applied yet"}
        />
      </StatGrid>

      {record.status === "staged" ? (
        <Card>
          <CardHeader
            title="Nothing has been written yet"
            description="Fix the rows with errors in your spreadsheet and upload again, or import the valid rows now and deal with the rest separately."
          />
          <CardBody className="flex flex-wrap items-center gap-3">
            <ApplyImportForm importId={record.id} rowsValid={record.rowsValid} />
            <DiscardImportForm importId={record.id} />
          </CardBody>
        </Card>
      ) : null}

      {failures.length > 0 ? (
        <FormAlert tone="warning" title={`${failures.length} row(s) needed attention`}>
          <ul className="mt-1 space-y-0.5">
            {failures.map((failure) => (
              <li key={failure.rowNumber}>
                Row {failure.rowNumber}: {failure.reason}
              </li>
            ))}
          </ul>
        </FormAlert>
      ) : null}

      <Card>
        <CardHeader
          title="Rows"
          description="Row numbers match the spreadsheet, so an error can be found and fixed where it lives."
        />
        <TableWrap>
          <Table>
            <THead>
              <TR>
                <TH>Row</TH>
                <TH>Status</TH>
                {columns.slice(0, 6).map((column) => (
                  <TH key={column}>{column.replace(/_/g, " ")}</TH>
                ))}
                <TH>Problems</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((row) => (
                <TR key={row.id}>
                  <TD className="tabular">{row.rowNumber}</TD>
                  <TD>
                    <Badge
                      tone={
                        row.status === "imported"
                          ? "success"
                          : row.status === "invalid" || row.status === "failed"
                            ? "danger"
                            : "info"
                      }
                    >
                      {row.status}
                    </Badge>
                    {row.residentCode ? (
                      <Link
                        href={`/app/residents/${row.residentId}`}
                        className="block text-[0.75rem] text-brand-text hover:underline"
                      >
                        {row.residentCode}
                      </Link>
                    ) : null}
                  </TD>
                  {columns.slice(0, 6).map((column) => (
                    <TD key={column} className="max-w-40 truncate text-ink-muted">
                      {row.raw[column] || "—"}
                    </TD>
                  ))}
                  <TD>
                    {row.errors.length === 0 ? (
                      <span className="text-ink-subtle">—</span>
                    ) : (
                      <ul className="space-y-0.5 text-[0.75rem] text-danger">
                        {row.errors.map((error) => (
                          <li key={error}>{error}</li>
                        ))}
                      </ul>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </TableWrap>
      </Card>
    </div>
  );
}
