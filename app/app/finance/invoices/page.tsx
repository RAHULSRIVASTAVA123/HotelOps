import Link from "next/link";
import { CalendarClock, Download, Plus, ReceiptText } from "lucide-react";

import {
  BillingRunForm,
  InvoiceForm,
  LateFeeForm,
} from "@/components/forms/finance-forms";
import { InvoiceStatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { FilterChips } from "@/components/ui/nav";
import { Pagination } from "@/components/ui/pagination";
import { SearchForm } from "@/components/ui/search-form";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableEmpty, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { resolveCycle } from "@/lib/domain/billing";
import { addDays, formatIsoDate, todayIn } from "@/lib/domain/dates";
import { BILLING_CYCLE_LABELS, type InvoiceStatus } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import {
  listBillingRuns,
  listInvoices,
  suggestedBillingReference,
} from "@/lib/services/billing";
import { getProperty } from "@/lib/services/properties";
import { listResidents } from "@/lib/services/residents";

export const metadata = { title: "Invoices" };

const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "overdue", label: "Overdue" },
  { value: "issued", label: "Issued" },
  { value: "part_paid", label: "Partly paid" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
];

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}) {
  const actor = await requireMember();
  const params = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const propertyId = actor.activePropertyId;
  if (!propertyId) {
    return <EmptyState title="No property selected" description="Choose a property first." />;
  }

  const page = Number(params.page ?? "1") || 1;
  const property = await getProperty(ctx, propertyId);
  const today = todayIn(property.timezone);

  const [invoices, runs, reference, residents] = await Promise.all([
    listInvoices(ctx, {
      propertyIds: [propertyId],
      status: (params.status as InvoiceStatus | "overdue" | undefined) ?? undefined,
      search: params.q,
      page,
    }),
    hasPerm(ctx, "billing:run") ? listBillingRuns(ctx, propertyId) : Promise.resolve([]),
    hasPerm(ctx, "billing:run")
      ? suggestedBillingReference(ctx, propertyId)
      : Promise.resolve(today),
    hasPerm(ctx, "invoice:create")
      ? listResidents(ctx, { propertyIds: [propertyId], status: "active", pageSize: 100 })
      : Promise.resolve(null),
  ]);

  const period = resolveCycle({
    cycle: property.billingCycle,
    anchorDay: property.billingAnchorDay,
    reference,
    graceDays: property.graceDays,
  });

  const exportQuery = new URLSearchParams({ propertyId });
  if (params.status) exportQuery.set("status", params.status);
  if (params.q) exportQuery.set("q", params.q);

  const latePolicy =
    property.lateFeePaise > 0 && property.lateFeePercentBps > 0
      ? `${formatPaise(property.lateFeePaise)} plus ${property.lateFeePercentBps / 100}%`
      : property.lateFeePaise > 0
        ? formatPaise(property.lateFeePaise)
        : property.lateFeePercentBps > 0
          ? `${property.lateFeePercentBps / 100}% of the outstanding amount`
          : "no late fee configured";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Finance"
        title="Invoices"
        description={`${property.name} bills ${BILLING_CYCLE_LABELS[property.billingCycle].toLowerCase()}, issued on day ${property.billingAnchorDay} with ${property.graceDays} days' grace.`}
        actions={
          <>
            <ButtonLink href={`/api/exports/invoices?${exportQuery.toString()}`} variant="secondary">
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </ButtonLink>

            {hasPerm(ctx, "invoice:create") && residents ? (
              <Modal
                trigger={
                  <>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    One-off invoice
                  </>
                }
                title="Issue a one-off invoice"
                description="For utilities, damages or any charge outside the rent cycle."
              >
                <InvoiceForm
                  residents={residents.rows.map((resident) => ({
                    id: resident.id,
                    name: resident.name,
                    code: resident.code,
                  }))}
                  defaultDueDate={addDays(today, 7)}
                />
              </Modal>
            ) : null}

            {hasPerm(ctx, "billing:run") ? (
              <Modal
                trigger={
                  <>
                    <CalendarClock className="h-4 w-4" aria-hidden="true" />
                    Run billing
                  </>
                }
                triggerVariant="primary"
                triggerSize="md"
                title={`Billing run — ${period.label}`}
                width="lg"
              >
                <BillingRunForm
                  propertyId={propertyId}
                  propertyName={property.name}
                  defaultReference={reference}
                  cycleLabel={BILLING_CYCLE_LABELS[property.billingCycle]}
                />
              </Modal>
            ) : null}
          </>
        }
      />

      <StatGrid>
        <StatTile
          label="Outstanding"
          value={formatPaise(invoices.sumOutstanding)}
          caption="Across the invoices in this view"
          tone={invoices.sumOutstanding > 0 ? "warning" : "success"}
        />
        <StatTile label="Invoices" value={invoices.total} caption="Matching the current filter" />
        <StatTile
          label="Next period"
          value={period.label}
          caption={`Due ${formatIsoDate(period.dueDate)}`}
        />
        {hasPerm(ctx, "billing:run") ? (
          <StatTile
            label="Late fee policy"
            value={latePolicy === "no late fee configured" ? "None" : latePolicy}
            caption="One fee per invoice, applied after the due date"
          />
        ) : null}
      </StatGrid>

      <Card>
        <CardHeader
          title="All invoices"
          description="A period that already has a live invoice is never billed twice."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {hasPerm(ctx, "billing:run") &&
              (property.lateFeePaise > 0 || property.lateFeePercentBps > 0) ? (
                <Modal trigger="Apply late fees" triggerSize="sm" title="Apply late fees" width="sm">
                  <LateFeeForm propertyId={propertyId} policy={latePolicy} />
                </Modal>
              ) : null}
              <SearchForm
                action="/app/finance/invoices"
                defaultValue={params.q}
                placeholder="Invoice or resident"
                hidden={{ status: params.status }}
              />
            </div>
          }
        />

        <div className="border-b border-line px-4 py-2.5 sm:px-5">
          <FilterChips
            param="status"
            basePath="/app/finance/invoices"
            activeValue={params.status}
            options={STATUS_OPTIONS}
          />
        </div>

        {invoices.rows.length === 0 ? (
          <EmptyState
            icon={<ReceiptText className="h-4 w-4" aria-hidden="true" />}
            title="No invoices in this view"
            description={
              params.status || params.q
                ? "Try clearing the filter."
                : "Run the billing cycle to issue this period's invoices."
            }
          />
        ) : (
          <>
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Invoice</TH>
                    <TH>Resident</TH>
                    <TH>Period</TH>
                    <TH>Due</TH>
                    <TH numeric>Total</TH>
                    <TH numeric>Outstanding</TH>
                    <TH>Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {invoices.rows.length === 0 ? (
                    <TableEmpty colSpan={7}>Nothing to show.</TableEmpty>
                  ) : (
                    invoices.rows.map((invoice) => (
                      <TR key={invoice.id}>
                        <TD>
                          <Link
                            href={`/app/finance/invoices/${invoice.id}`}
                            className="font-medium text-brand-text hover:underline"
                          >
                            {invoice.number}
                          </Link>
                        </TD>
                        <TD>
                          <Link
                            href={`/app/residents/${invoice.residentId}`}
                            className="text-ink hover:underline"
                          >
                            {invoice.residentName}
                          </Link>
                          <span className="block text-[0.75rem] text-ink-subtle">
                            {invoice.residentCode}
                          </span>
                        </TD>
                        <TD>{invoice.cycleKey}</TD>
                        <TD>{formatIsoDate(invoice.dueDate)}</TD>
                        <TD numeric>{formatPaise(invoice.totalPaise)}</TD>
                        <TD numeric>
                          {invoice.outstandingPaise > 0
                            ? formatPaise(invoice.outstandingPaise)
                            : "—"}
                        </TD>
                        <TD>
                          <InvoiceStatusBadge status={invoice.status} overdue={invoice.overdue} />
                        </TD>
                      </TR>
                    ))
                  )}
                </TBody>
              </Table>
            </TableWrap>
            <Pagination
              page={page}
              pageSize={invoices.pageSize}
              total={invoices.total}
              basePath="/app/finance/invoices"
              params={{ status: params.status, q: params.q }}
            />
          </>
        )}
      </Card>

      {runs.length > 0 ? (
        <Card>
          <CardHeader
            title="Recent billing runs"
            description="Each run records what it created and what it skipped."
          />
          <TableWrap>
            <Table>
              <THead>
                <TR>
                  <TH>Period</TH>
                  <TH>Run at</TH>
                  <TH numeric>Created</TH>
                  <TH numeric>Skipped</TH>
                  <TH numeric>Billed</TH>
                </TR>
              </THead>
              <TBody>
                {runs.map((run) => (
                  <TR key={run.id}>
                    <TD>
                      {run.cycleKey}
                      <span className="block text-[0.75rem] text-ink-subtle">
                        {formatIsoDate(run.periodStart)} – {formatIsoDate(run.periodEnd)}
                      </span>
                    </TD>
                    <TD>{formatIsoDate(run.createdAt.toISOString().slice(0, 10))}</TD>
                    <TD numeric>{run.invoicesCreated}</TD>
                    <TD numeric>{run.invoicesSkipped}</TD>
                    <TD numeric>{formatPaise(run.totalPaise)}</TD>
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
