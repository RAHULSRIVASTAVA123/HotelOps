import Link from "next/link";
import { Download, UserPlus, Users } from "lucide-react";

import { ResidentStatusBadge, Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { FilterChips } from "@/components/ui/nav";
import { Pagination } from "@/components/ui/pagination";
import { SearchForm } from "@/components/ui/search-form";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableEmpty, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatIsoDate } from "@/lib/domain/dates";
import { RESIDENT_STATUSES, type ResidentStatus } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listResidents } from "@/lib/services/residents";

export const metadata = { title: "Residents" };

const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "active", label: "In residence" },
  { value: "reserved", label: "Reserved" },
  { value: "onboarding", label: "Onboarding" },
  { value: "notice", label: "On notice" },
  { value: "dues", label: "With dues" },
  { value: "checked_out", label: "Checked out" },
];

export default async function ResidentsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const scope = actor.activePropertyId ? [actor.activePropertyId] : [];
  const page = Number(params.page ?? "1") || 1;

  const status =
    params.status === "dues" || RESIDENT_STATUSES.includes(params.status as ResidentStatus)
      ? (params.status as ResidentStatus | "dues")
      : undefined;

  const { rows, total, pageSize } = await listResidents(ctx, {
    propertyIds: scope,
    status,
    search: params.q,
    page,
  });

  const exportQuery = new URLSearchParams();
  if (params.status) exportQuery.set("status", params.status);
  if (params.q) exportQuery.set("q", params.q);
  if (actor.activePropertyId) exportQuery.set("propertyId", actor.activePropertyId);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="People"
        title="Residents"
        description="Everyone on record at this property, with the bed they hold and what they owe."
        actions={
          <>
            <ButtonLink href={`/api/exports/residents?${exportQuery.toString()}`} variant="secondary">
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </ButtonLink>
            {hasPerm(ctx, "resident:create") ? (
              <ButtonLink href="/app/residents/new" variant="primary">
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                Add resident
              </ButtonLink>
            ) : null}
          </>
        }
      />

      <Card>
        <CardHeader
          title={`${total} resident${total === 1 ? "" : "s"}`}
          description="Dues are the resident's running balance, not just the current invoice."
          actions={
            <SearchForm
              action="/app/residents"
              defaultValue={params.q}
              placeholder="Name, code or phone"
              hidden={{ status: params.status }}
            />
          }
        />

        <div className="border-b border-line px-4 py-2.5 sm:px-5">
          <FilterChips
            param="status"
            basePath="/app/residents"
            activeValue={params.status}
            options={STATUS_OPTIONS}
          />
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={<Users className="h-4 w-4" aria-hidden="true" />}
            title="No residents match this view"
            description={
              params.q || params.status
                ? "Try clearing the search or the filter."
                : "Add a resident, or bring your existing register across from Import data."
            }
            action={
              params.q || params.status ? (
                <ButtonLink href="/app/residents">Clear filters</ButtonLink>
              ) : (
                <ButtonLink href="/app/import">Import a spreadsheet</ButtonLink>
              )
            }
          />
        ) : (
          <>
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Resident</TH>
                    <TH>Bed</TH>
                    <TH>Status</TH>
                    <TH>Since</TH>
                    <TH numeric>Rent</TH>
                    <TH numeric>Balance</TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.length === 0 ? (
                    <TableEmpty colSpan={6}>Nothing to show.</TableEmpty>
                  ) : (
                    rows.map((resident) => (
                      <TR key={resident.id}>
                        <TD>
                          <Link
                            href={`/app/residents/${resident.id}`}
                            className="font-medium text-brand-text hover:underline"
                          >
                            {resident.name}
                          </Link>
                          <span className="block text-[0.75rem] text-ink-subtle">
                            {resident.code} · {resident.phone}
                          </span>
                        </TD>
                        <TD>
                          {resident.roomCode ? (
                            <span>
                              {resident.roomCode}-{resident.bedLabel}
                              {resident.allocationStatus === "reserved" ? (
                                <span className="block text-[0.75rem] text-warning">Held</span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-ink-subtle">Not allocated</span>
                          )}
                        </TD>
                        <TD>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <ResidentStatusBadge status={resident.status} />
                            {resident.verificationStatus === "pending" &&
                            resident.status !== "checked_out" ? (
                              <Badge tone="info">Documents pending</Badge>
                            ) : null}
                            {resident.verificationStatus === "failed" ? (
                              <Badge tone="danger">Verification failed</Badge>
                            ) : null}
                          </div>
                        </TD>
                        <TD>{resident.joinedAt ? formatIsoDate(resident.joinedAt) : "—"}</TD>
                        <TD numeric>{formatPaise(resident.rentPaise)}</TD>
                        <TD numeric>
                          <span
                            className={
                              resident.balance.duesPaise > 0
                                ? "font-medium text-danger"
                                : resident.balance.duesPaise < 0
                                  ? "text-success"
                                  : "text-ink-muted"
                            }
                          >
                            {resident.balance.duesPaise === 0
                              ? "Settled"
                              : resident.balance.duesPaise > 0
                                ? formatPaise(resident.balance.duesPaise)
                                : `${formatPaise(-resident.balance.duesPaise)} in credit`}
                          </span>
                          {resident.balance.depositHeldPaise > 0 ? (
                            <span className="block text-[0.75rem] text-ink-subtle">
                              {formatPaise(resident.balance.depositHeldPaise)} deposit
                            </span>
                          ) : null}
                        </TD>
                      </TR>
                    ))
                  )}
                </TBody>
              </Table>
            </TableWrap>
            <Pagination
              page={page}
              pageSize={pageSize}
              total={total}
              basePath="/app/residents"
              params={{ status: params.status, q: params.q }}
            />
          </>
        )}
      </Card>
    </div>
  );
}
