import Link from "next/link";
import { LogOut } from "lucide-react";

import { CheckoutStatusBadge } from "@/components/ui/badge";
import { FilterChips } from "@/components/ui/nav";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableEmpty, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatIsoDate, relativeDays, todayIn } from "@/lib/domain/dates";
import type { CheckoutStatus } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { listCheckouts } from "@/lib/services/checkouts";
import { actorFromSession, serviceContext } from "@/lib/services/context";

export const metadata = { title: "Notices & checkout" };

const STATUS_OPTIONS = [
  { value: "open", label: "In progress" },
  { value: "notice", label: "Notice given" },
  { value: "inspected", label: "Inspected" },
  { value: "disputed", label: "Disputed" },
  { value: "approved", label: "Approved" },
  { value: "completed", label: "Completed" },
  { value: "all", label: "Everything" },
];

export default async function CheckoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const propertyId = actor.activePropertyId;
  if (!propertyId) {
    return <EmptyState title="No property selected" description="Choose a property first." />;
  }

  const today = todayIn(actor.org.timezone);
  const status = (params.status as CheckoutStatus | "open" | "all") ?? "open";
  const rows = await listCheckouts(ctx, { propertyIds: [propertyId], status });

  const awaitingInspection = rows.filter((row) => row.checkout.status === "notice").length;
  const awaitingApproval = rows.filter((row) => row.checkout.status === "inspected").length;
  const disputed = rows.filter((row) => row.checkout.status === "disputed").length;
  const refundable = rows
    .filter((row) => row.checkout.status === "approved")
    .reduce((total, row) => total + row.checkout.refundablePaise, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operations"
        title="Notices & checkout"
        description="Notice, inspection, itemised deductions, approval, refund. Each step is timestamped and the original notice is never overwritten."
      />

      <StatGrid>
        <StatTile
          label="Awaiting inspection"
          value={awaitingInspection}
          tone={awaitingInspection > 0 ? "warning" : "neutral"}
          caption="Notice given, room not yet checked"
        />
        <StatTile
          label="Awaiting approval"
          value={awaitingApproval}
          caption="Inspected, settlement not yet approved"
        />
        <StatTile
          label="Disputed"
          value={disputed}
          tone={disputed > 0 ? "danger" : "success"}
          caption="Cannot be finalised until resolved"
        />
        <StatTile
          label="Refunds to pay"
          value={formatPaise(refundable)}
          caption="Approved settlements awaiting payment"
        />
      </StatGrid>

      <Card>
        <CardHeader title={`${rows.length} checkout${rows.length === 1 ? "" : "s"}`} />
        <div className="border-b border-line px-4 py-2.5 sm:px-5">
          <FilterChips
            param="status"
            basePath="/app/checkouts"
            activeValue={params.status ?? "open"}
            options={STATUS_OPTIONS}
          />
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={<LogOut className="h-4 w-4" aria-hidden="true" />}
            title="Nothing in this view"
            description="Notice can be given from a resident's page, or by the resident in their portal."
          />
        ) : (
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Resident</TH>
                  <TH>Bed</TH>
                  <TH>Exit date</TH>
                  <TH numeric>Deposit</TH>
                  <TH numeric>Dues</TH>
                  <TH numeric>Refundable</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {rows.length === 0 ? (
                  <TableEmpty colSpan={7}>Nothing to show.</TableEmpty>
                ) : (
                  rows.map((row) => (
                    <TR key={row.checkout.id}>
                      <TD>
                        <Link
                          href={`/app/checkouts/${row.checkout.id}`}
                          className="font-medium text-brand-text hover:underline"
                        >
                          {row.residentName}
                        </Link>
                        <span className="block text-[0.75rem] text-ink-subtle">
                          {row.residentCode}
                        </span>
                      </TD>
                      <TD>{row.roomCode ? `${row.roomCode}-${row.bedLabel}` : "—"}</TD>
                      <TD>
                        {formatIsoDate(row.checkout.computedExitDate)}
                        <span className="block text-[0.75rem] text-ink-subtle">
                          {relativeDays(today, row.checkout.computedExitDate)}
                        </span>
                      </TD>
                      <TD numeric>{formatPaise(row.depositHeldPaise)}</TD>
                      <TD numeric>
                        <span className={row.duesPaise > 0 ? "text-danger" : "text-ink-muted"}>
                          {row.duesPaise > 0 ? formatPaise(row.duesPaise) : "—"}
                        </span>
                      </TD>
                      <TD numeric>
                        {row.refundPaise !== null
                          ? `${formatPaise(row.refundPaise)} paid`
                          : formatPaise(row.checkout.refundablePaise)}
                      </TD>
                      <TD>
                        <CheckoutStatusBadge status={row.checkout.status} />
                      </TD>
                    </TR>
                  ))
                )}
              </TBody>
            </Table>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
