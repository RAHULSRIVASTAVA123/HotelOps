import Link from "next/link";
import { Download } from "lucide-react";

import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { monthBounds } from "@/lib/domain/billing";
import { addDays, formatIsoDate, todayIn } from "@/lib/domain/dates";
import { PAYMENT_METHOD_LABELS } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { occupancyRate } from "@/lib/services/properties";
import { collectionTrend, duesAging, financeSummary, portfolioReport } from "@/lib/services/reports";

export const metadata = { title: "Reports" };

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (!hasPerm(ctx, "invoice:read")) {
    return (
      <EmptyState
        title="Reports are not part of your role"
        description="Owners, administrators and accountants can see the finance reports."
      />
    );
  }

  const today = todayIn(actor.org.timezone);
  const month = monthBounds(today);
  const from = params.from ?? month.start;
  const to = params.to ?? month.end;

  const scope = actor.activePropertyId ? [actor.activePropertyId] : [];

  const [summary, aging, portfolio, trend] = await Promise.all([
    financeSummary(ctx, scope, from, to),
    duesAging(ctx, scope),
    portfolioReport(ctx),
    collectionTrend(ctx, scope, 30),
  ]);

  const peak = Math.max(...trend.map((point) => point.amountPaise), 1);
  const exportQuery = new URLSearchParams({ from, to });
  if (actor.activePropertyId) exportQuery.set("propertyId", actor.activePropertyId);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Finance"
        title="Reports"
        description="Cash and accrual views side by side, with deposits kept out of income. Figures come from the same records as the lists, so they reconcile."
        actions={
          <ButtonLink href={`/api/exports/finance?${exportQuery.toString()}`} variant="secondary">
            <Download className="h-4 w-4" aria-hidden="true" />
            Export CSV
          </ButtonLink>
        }
        meta={
          <form action="/app/reports" className="flex flex-wrap items-end gap-2">
            <label className="text-[0.75rem] text-ink-muted">
              From
              <input
                type="date"
                name="from"
                defaultValue={from}
                className="ml-1.5 rounded-md border border-line bg-surface px-2 py-1 text-[0.8125rem] text-ink"
              />
            </label>
            <label className="text-[0.75rem] text-ink-muted">
              To
              <input
                type="date"
                name="to"
                defaultValue={to}
                className="ml-1.5 rounded-md border border-line bg-surface px-2 py-1 text-[0.8125rem] text-ink"
              />
            </label>
            <button
              type="submit"
              className="rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[0.8125rem] font-medium text-ink hover:bg-surface-muted"
            >
              Apply
            </button>
          </form>
        }
      />

      <StatGrid>
        <StatTile
          label="Billed"
          value={formatPaise(summary.billedPaise)}
          caption="Invoiced in the period, excluding deposits"
        />
        <StatTile
          label="Received"
          value={formatPaise(summary.receivedPaise)}
          caption={`${formatPaise(summary.depositReceivedPaise)} of it is deposit`}
          tone="success"
        />
        <StatTile
          label="Expenses"
          value={formatPaise(summary.expensePaise)}
          caption="Recorded against this property"
        />
        <StatTile
          label="Cash surplus"
          value={formatPaise(summary.cashSurplusPaise)}
          caption="Received less deposits and expenses — not profit"
          tone={summary.cashSurplusPaise >= 0 ? "success" : "danger"}
        />
      </StatGrid>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Cash and accrual"
            description="Two honest views of the same period rather than one number that means neither."
          />
          <CardBody>
            <dl className="space-y-2 text-[0.8125rem]">
              {[
                ["Invoiced (excluding deposit)", summary.billedPaise],
                ["Deposit invoiced", summary.depositBilledPaise],
                ["Discounts given", -summary.discountPaise],
                ["Late fees charged", summary.lateFeePaise],
                ["Received in cash terms", summary.receivedPaise],
                ["Provider fees", -summary.providerFeePaise],
                ["Expenses", -summary.expensePaise],
              ].map(([label, value]) => (
                <div key={label as string} className="flex justify-between">
                  <dt className="text-ink-muted">{label}</dt>
                  <dd className="tabular text-ink">{formatPaise(value as number)}</dd>
                </div>
              ))}
              <div className="flex justify-between border-t border-line pt-2 font-semibold">
                <dt className="text-ink">Accrual surplus</dt>
                <dd className="tabular text-ink">{formatPaise(summary.accrualSurplusPaise)}</dd>
              </div>
              <div className="flex justify-between font-semibold">
                <dt className="text-ink">Cash surplus</dt>
                <dd className="tabular text-ink">{formatPaise(summary.cashSurplusPaise)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[0.75rem] text-ink-subtle">
              {formatIsoDate(from)} to {formatIsoDate(to)}. Deposits are a liability and are never
              counted as income.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Dues by age"
            description="How long each unpaid invoice has been outstanding."
          />
          <CardBody>
            <ul className="space-y-2">
              {aging.buckets.map((bucket) => {
                const share = aging.totalPaise
                  ? Math.round((bucket.amountPaise / aging.totalPaise) * 100)
                  : 0;
                return (
                  <li key={bucket.label} className="flex items-center gap-3">
                    <span className="w-28 shrink-0 text-[0.8125rem] text-ink-muted">
                      {bucket.label}
                    </span>
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                      <span
                        className={`block h-full rounded-full ${
                          bucket.fromDays > 60
                            ? "bg-danger"
                            : bucket.fromDays > 0
                              ? "bg-warning"
                              : "bg-success"
                        }`}
                        style={{ width: `${share}%` }}
                      />
                    </span>
                    <span className="w-28 shrink-0 text-right text-[0.8125rem] tabular text-ink">
                      {formatPaise(bucket.amountPaise)}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-[0.75rem] text-ink-subtle">
              {formatPaise(aging.totalPaise)} outstanding in total.{" "}
              <Link href="/app/finance/invoices?status=overdue" className="text-brand-text hover:underline">
                See the overdue list
              </Link>
              .
            </p>
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Collections, last 30 days"
          description="Payments received per day, including deposits."
        />
        <CardBody>
          <div className="flex h-28 items-end gap-0.5">
            {trend.map((point) => (
              <div
                key={point.date}
                className="group relative flex-1"
                title={`${formatIsoDate(point.date)}: ${formatPaise(point.amountPaise)}`}
              >
                <div
                  className="w-full rounded-t bg-brand/80 transition-colors group-hover:bg-brand"
                  style={{ height: `${Math.max((point.amountPaise / peak) * 100, 2)}%` }}
                />
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[0.75rem] text-ink-subtle">
            <span>{formatIsoDate(addDays(today, -29))}</span>
            <span>Peak {formatPaise(peak)}</span>
            <span>{formatIsoDate(today)}</span>
          </div>
        </CardBody>
      </Card>

      {summary.byMethod.length > 0 ? (
        <Card>
          <CardHeader title="Received by method" />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Method</TH>
                  <TH numeric>Amount</TH>
                  <TH numeric>Share</TH>
                </TR>
              </THead>
              <TBody>
                {summary.byMethod.map((row) => (
                  <TR key={row.method}>
                    <TD>{PAYMENT_METHOD_LABELS[row.method]}</TD>
                    <TD numeric>{formatPaise(row.totalPaise)}</TD>
                    <TD numeric>
                      {summary.receivedPaise
                        ? `${Math.round((row.totalPaise / summary.receivedPaise) * 100)}%`
                        : "—"}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </Card>
      ) : null}

      {portfolio.length > 1 ? (
        <Card>
          <CardHeader
            title="Portfolio"
            description="Every property you can see, using the same metric definitions."
          />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Property</TH>
                  <TH numeric>Beds</TH>
                  <TH numeric>Occupancy</TH>
                  <TH numeric>Residents</TH>
                  <TH numeric>Outstanding</TH>
                  <TH numeric>Collected (month)</TH>
                  <TH numeric>Open tickets</TH>
                </TR>
              </THead>
              <TBody>
                {portfolio.map((row) => (
                  <TR key={row.propertyId}>
                    <TD>
                      {row.propertyName}
                      <span className="block text-[0.75rem] text-ink-subtle">{row.city}</span>
                    </TD>
                    <TD numeric>{row.capacity.beds}</TD>
                    <TD numeric>{occupancyRate(row.capacity)}%</TD>
                    <TD numeric>{row.residentsActive}</TD>
                    <TD numeric>{formatPaise(row.outstandingPaise)}</TD>
                    <TD numeric>{formatPaise(row.collectedThisMonthPaise)}</TD>
                    <TD numeric>{row.openTickets}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </TableWrap>
        </Card>
      ) : null}
    </div>
  );
}
