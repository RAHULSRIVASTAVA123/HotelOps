import Link from "next/link";
import { Download, IndianRupee, Plus } from "lucide-react";

import { ConfirmActionForm } from "@/components/forms/common";
import { PaymentForm } from "@/components/forms/finance-forms";
import { PaymentStatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { FilterChips } from "@/components/ui/nav";
import { Pagination } from "@/components/ui/pagination";
import { SearchForm } from "@/components/ui/search-form";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableEmpty, TableWrap } from "@/components/ui/table";
import { reversePaymentAction } from "@/lib/actions/finance";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { monthBounds } from "@/lib/domain/billing";
import { formatTimestampDate, todayIn } from "@/lib/domain/dates";
import { PAYMENT_METHOD_LABELS, type PaymentStatus } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { collectionsBetween, listPayments, newIdempotencyKey } from "@/lib/services/payments";
import { listResidents } from "@/lib/services/residents";

export const metadata = { title: "Payments" };

const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "succeeded", label: "Succeeded" },
  { value: "pending", label: "Pending" },
  { value: "failed", label: "Failed" },
  { value: "reversed", label: "Reversed" },
  { value: "unreconciled", label: "Not reconciled" },
];

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string; record?: string }>;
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
  const today = todayIn(actor.org.timezone);
  const month = monthBounds(today);

  const [payments, collections, residents] = await Promise.all([
    listPayments(ctx, {
      propertyIds: [propertyId],
      status: (params.status as PaymentStatus | "unreconciled" | undefined) ?? undefined,
      search: params.q,
      page,
    }),
    collectionsBetween(ctx, [propertyId], month.start, month.end),
    hasPerm(ctx, "payment:record")
      ? listResidents(ctx, { propertyIds: [propertyId], pageSize: 100 })
      : Promise.resolve(null),
  ]);

  const exportQuery = new URLSearchParams({ propertyId });
  if (params.status) exportQuery.set("status", params.status);
  if (params.q) exportQuery.set("q", params.q);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Finance"
        title="Payments"
        description="Receipts taken at the desk and payments confirmed by the provider. A payment is only income once the provider confirms it."
        actions={
          <>
            <ButtonLink href={`/api/exports/payments?${exportQuery.toString()}`} variant="secondary">
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </ButtonLink>
            {residents ? (
              <Modal
                trigger={
                  <>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Record payment
                  </>
                }
                triggerVariant="primary"
                triggerSize="md"
                title="Record a payment"
                description="For cash, UPI, bank transfers and cheques taken outside the gateway."
              >
                <PaymentForm
                  today={today}
                  duesPaise={0}
                  openInvoices={[]}
                  idempotencyKey={newIdempotencyKey()}
                  residentOptions={residents.rows.map((resident) => ({
                    id: resident.id,
                    name: resident.name,
                    code: resident.code,
                  }))}
                />
              </Modal>
            ) : null}
          </>
        }
      />

      <StatGrid>
        <StatTile
          label="Collected this month"
          value={formatPaise(collections.receivedPaise)}
          caption={`${formatPaise(collections.depositPaise)} of it is refundable deposit`}
          tone="success"
        />
        <StatTile
          label="Provider fees"
          value={formatPaise(collections.feePaise)}
          caption="Deducted by the gateway from online payments"
        />
        {collections.byMethod.slice(0, 2).map((method) => (
          <StatTile
            key={method.method}
            label={PAYMENT_METHOD_LABELS[method.method]}
            value={formatPaise(method.totalPaise)}
            caption="Received this month"
          />
        ))}
      </StatGrid>

      <Card>
        <CardHeader
          title={`${payments.total} payment${payments.total === 1 ? "" : "s"}`}
          description="Reversing a payment puts the invoices back and posts reversing entries; nothing is deleted."
          actions={
            <SearchForm
              action="/app/finance/payments"
              defaultValue={params.q}
              placeholder="Receipt, reference or resident"
              hidden={{ status: params.status }}
            />
          }
        />

        <div className="border-b border-line px-4 py-2.5 sm:px-5">
          <FilterChips
            param="status"
            basePath="/app/finance/payments"
            activeValue={params.status}
            options={STATUS_OPTIONS}
          />
        </div>

        {payments.rows.length === 0 ? (
          <EmptyState
            icon={<IndianRupee className="h-4 w-4" aria-hidden="true" />}
            title="No payments in this view"
            description="Receipts recorded at the desk and confirmed online payments both appear here."
          />
        ) : (
          <>
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Receipt</TH>
                    <TH>Resident</TH>
                    <TH>Received</TH>
                    <TH>Method</TH>
                    <TH numeric>Amount</TH>
                    <TH numeric>Applied</TH>
                    <TH>Status</TH>
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {payments.rows.length === 0 ? (
                    <TableEmpty colSpan={8}>Nothing to show.</TableEmpty>
                  ) : (
                    payments.rows.map((payment) => (
                      <TR key={payment.id}>
                        <TD>
                          {payment.receiptNumber ? (
                            <Link
                              href={`/api/receipts/${payment.id}`}
                              className="font-medium text-brand-text hover:underline"
                            >
                              {payment.receiptNumber}
                            </Link>
                          ) : (
                            <span className="text-ink-subtle">—</span>
                          )}
                          {payment.isDeposit ? (
                            <span className="block text-[0.75rem] text-ink-subtle">Deposit</span>
                          ) : null}
                        </TD>
                        <TD>
                          <Link
                            href={`/app/residents/${payment.residentId}`}
                            className="text-ink hover:underline"
                          >
                            {payment.residentName}
                          </Link>
                          <span className="block text-[0.75rem] text-ink-subtle">
                            {payment.residentCode}
                          </span>
                        </TD>
                        <TD>{formatTimestampDate(payment.receivedAt, actor.org.timezone)}</TD>
                        <TD>
                          {PAYMENT_METHOD_LABELS[payment.method]}
                          {payment.reference ? (
                            <span className="block text-[0.75rem] text-ink-subtle">
                              {payment.reference}
                            </span>
                          ) : null}
                        </TD>
                        <TD numeric>{formatPaise(payment.amountPaise)}</TD>
                        <TD numeric>
                          {payment.isDeposit ? (
                            <span className="text-ink-subtle">Held</span>
                          ) : payment.allocatedPaise < payment.amountPaise ? (
                            <span className="text-warning">
                              {formatPaise(payment.allocatedPaise)}
                            </span>
                          ) : (
                            formatPaise(payment.allocatedPaise)
                          )}
                        </TD>
                        <TD>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <PaymentStatusBadge status={payment.status} />
                            {payment.status === "succeeded" && !payment.reconciledAt ? (
                              <span className="text-[0.6875rem] text-ink-subtle">unmatched</span>
                            ) : null}
                          </div>
                        </TD>
                        <TD>
                          {hasPerm(ctx, "payment:reverse") && payment.status === "succeeded" ? (
                            <Modal
                              trigger="Reverse"
                              triggerSize="sm"
                              triggerVariant="ghost"
                              title={`Reverse ${payment.receiptNumber ?? "payment"}`}
                              width="sm"
                            >
                              <ConfirmActionForm
                                action={reversePaymentAction}
                                values={{ paymentId: payment.id }}
                                label="Reverse payment"
                                variant="danger"
                                reasonLabel="Reason"
                                reasonRequired
                                reasonPlaceholder="Cheque bounced"
                                description="The invoices this receipt settled go back to their earlier state and reversing entries are posted to the resident's statement."
                              />
                            </Modal>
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
              pageSize={payments.pageSize}
              total={payments.total}
              basePath="/app/finance/payments"
              params={{ status: params.status, q: params.q }}
            />
          </>
        )}
      </Card>
    </div>
  );
}
