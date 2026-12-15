import Link from "next/link";
import { notFound } from "next/navigation";

import {
  ApproveSettlementForm,
  CancelNoticeForm,
  CompleteCheckoutForm,
  DisputeForm,
  InspectionForm,
} from "@/components/forms/checkout-forms";
import { Badge, CheckoutStatusBadge } from "@/components/ui/badge";
import { FormAlert } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import {
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  DescriptionList,
  PageHeader,
} from "@/components/ui/surface";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime, formatIsoDate } from "@/lib/domain/dates";
import { PAYMENT_METHOD_LABELS } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { isAppError } from "@/lib/errors";
import { getCheckoutDetail } from "@/lib/services/checkouts";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { newIdempotencyKey } from "@/lib/services/payments";

export const metadata = { title: "Checkout" };

export default async function CheckoutDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireMember();
  const { id } = await params;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  let detail;
  try {
    detail = await getCheckoutDetail(ctx, id);
  } catch (error) {
    if (isAppError(error) && (error.code === "not_found" || error.code === "forbidden")) notFound();
    throw error;
  }

  const { checkout, settlement } = detail;
  const open = !["completed", "cancelled"].includes(checkout.status);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={`${detail.propertyName} · ${detail.residentCode}`}
        title={`Checkout — ${detail.residentName}`}
        description={`Notice given ${formatDateTime(checkout.noticeAt, actor.org.timezone)} by ${checkout.noticeByLabel ?? "staff"}`}
        meta={
          <>
            <CheckoutStatusBadge status={checkout.status} />
            {detail.roomCode ? (
              <Badge tone="neutral">
                Bed {detail.roomCode}-{detail.bedLabel}
              </Badge>
            ) : null}
            {!detail.noticePeriodMet ? (
              <Badge tone="warning">Short notice — policy date applied</Badge>
            ) : null}
          </>
        }
        actions={
          <>
            {open && hasPerm(ctx, "checkout:inspect") && checkout.status !== "approved" ? (
              <Modal
                trigger={checkout.status === "notice" ? "Record inspection" : "Update inspection"}
                triggerVariant="primary"
                triggerSize="md"
                title="Room inspection"
              >
                <InspectionForm
                  checkoutId={checkout.id}
                  existing={detail.deductions.map((row) => ({
                    reason: row.reason,
                    amountPaise: row.amountPaise,
                  }))}
                  note={checkout.inspectionNote}
                />
              </Modal>
            ) : null}

            {open && hasPerm(ctx, "checkout:approve") && checkout.status === "inspected" ? (
              <Modal
                trigger="Approve settlement"
                triggerVariant="primary"
                triggerSize="md"
                title="Approve the settlement"
              >
                <ApproveSettlementForm
                  checkoutId={checkout.id}
                  depositPaise={detail.depositHeldPaise}
                  duesPaise={settlement.outstandingDuesPaise}
                  advanceCreditPaise={settlement.advanceCreditPaise}
                  deductionsPaise={detail.deductions.reduce(
                    (total, row) => total + row.amountPaise,
                    0,
                  )}
                  refundablePaise={settlement.refundablePaise}
                  payablePaise={settlement.payablePaise}
                />
              </Modal>
            ) : null}

            {open && hasPerm(ctx, "checkout:complete") && checkout.status === "approved" ? (
              <Modal
                trigger="Complete and refund"
                triggerVariant="primary"
                triggerSize="md"
                title="Complete the checkout"
              >
                <CompleteCheckoutForm
                  checkoutId={checkout.id}
                  refundPaise={settlement.refundablePaise}
                  idempotencyKey={newIdempotencyKey()}
                />
              </Modal>
            ) : null}

            {open && hasPerm(ctx, "checkout:inspect") ? (
              <Modal trigger="Dispute" triggerSize="md" triggerVariant="ghost" title="Raise a dispute" width="sm">
                <DisputeForm checkoutId={checkout.id} />
              </Modal>
            ) : null}

            {open && !checkout.approvedAt && hasPerm(ctx, "checkout:create") ? (
              <Modal trigger="Cancel notice" triggerSize="md" triggerVariant="ghost" title="Cancel the notice" width="sm">
                <CancelNoticeForm checkoutId={checkout.id} />
              </Modal>
            ) : null}
          </>
        }
      />

      {checkout.status === "disputed" ? (
        <FormAlert tone="warning" title="Settlement disputed">
          {checkout.disputeNote}
          <p className="mt-1">
            Record the inspection again with the agreed deductions before approving.
          </p>
        </FormAlert>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader
            title="Settlement"
            description={
              checkout.status === "completed"
                ? "Final figures as settled."
                : "Figures update as dues and deductions change, and stop moving once approved."
            }
          />
          <CardBody>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-ink-muted">Deposit held</dt>
                <dd className="tabular text-ink">{formatPaise(detail.depositHeldPaise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Outstanding dues</dt>
                <dd className="tabular text-ink">
                  {settlement.outstandingDuesPaise > 0
                    ? `− ${formatPaise(settlement.outstandingDuesPaise)}`
                    : "—"}
                </dd>
              </div>
              {settlement.advanceCreditPaise > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Advance credit to return</dt>
                  <dd className="tabular text-ink">
                    {formatPaise(settlement.advanceCreditPaise)}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between">
                <dt className="text-ink-muted">Deductions claimed</dt>
                <dd className="tabular text-ink">
                  {detail.deductions.length > 0
                    ? `− ${formatPaise(detail.deductions.reduce((total, row) => total + row.amountPaise, 0))}`
                    : "—"}
                </dd>
              </div>
              <div className="flex justify-between border-t border-line pt-2 text-base font-semibold">
                <dt className="text-ink">
                  {settlement.payablePaise > 0 ? "Still owed by resident" : "Refundable"}
                </dt>
                <dd className="tabular text-ink">
                  {formatPaise(
                    settlement.payablePaise > 0
                      ? settlement.payablePaise
                      : settlement.refundablePaise,
                  )}
                </dd>
              </div>
            </dl>

            {detail.deductions.length > 0 ? (
              <div className="mt-4">
                <h3 className="text-[0.8125rem] font-semibold text-ink">Itemised deductions</h3>
                <TableWrap className="mt-2 border border-line">
                  <Table>
                    <THead>
                      <TR>
                        <TH>Reason</TH>
                        <TH numeric>Amount</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {detail.deductions.map((deduction) => (
                        <TR key={deduction.id}>
                          <TD>{deduction.reason}</TD>
                          <TD numeric>{formatPaise(deduction.amountPaise)}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableWrap>
              </div>
            ) : null}

            {detail.refund ? (
              <div className="mt-4 rounded-md border border-success-border bg-success-soft px-3 py-2.5 text-[0.8125rem]">
                <p className="font-semibold text-success">
                  {formatPaise(detail.refund.amountPaise)} refunded
                </p>
                <p className="mt-0.5 text-ink-muted">
                  {PAYMENT_METHOD_LABELS[detail.refund.method]}
                  {detail.refund.reference ? ` · ${detail.refund.reference}` : ""} ·{" "}
                  {formatDateTime(detail.refund.processedAt, actor.org.timezone)}
                </p>
              </div>
            ) : null}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Notice" />
          <CardBody>
            <DescriptionList className="sm:grid-cols-1">
              <DescriptionItem label="Resident">
                <Link
                  href={`/app/residents/${checkout.residentId}`}
                  className="text-brand-text hover:underline"
                >
                  {detail.residentName}
                </Link>
              </DescriptionItem>
              <DescriptionItem label="Date requested">
                {formatIsoDate(checkout.requestedExitDate)}
              </DescriptionItem>
              <DescriptionItem label="Exit date applied">
                {formatIsoDate(checkout.computedExitDate)}
                <span className="block text-[0.75rem] text-ink-subtle">
                  {checkout.noticePeriodDays}-day notice policy
                </span>
              </DescriptionItem>
              {checkout.noticeReason ? (
                <DescriptionItem label="Reason given">{checkout.noticeReason}</DescriptionItem>
              ) : null}
              {checkout.inspectionNote ? (
                <DescriptionItem label="Inspection">
                  <span className="whitespace-pre-wrap">{checkout.inspectionNote}</span>
                  {checkout.inspectedAt ? (
                    <span className="mt-1 block text-[0.75rem] text-ink-subtle">
                      {formatDateTime(checkout.inspectedAt, actor.org.timezone)}
                    </span>
                  ) : null}
                </DescriptionItem>
              ) : null}
              {checkout.approvedAt ? (
                <DescriptionItem label="Approved">
                  {formatDateTime(checkout.approvedAt, actor.org.timezone)}
                </DescriptionItem>
              ) : null}
              {checkout.exitConfirmedAt ? (
                <DescriptionItem label="Physical exit confirmed">
                  {formatDateTime(checkout.exitConfirmedAt, actor.org.timezone)}
                </DescriptionItem>
              ) : null}
            </DescriptionList>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
