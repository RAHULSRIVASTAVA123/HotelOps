import Link from "next/link";
import { notFound } from "next/navigation";
import { Download, FileText, ShieldCheck } from "lucide-react";

import {
  CancelHoldForm,
  CheckInForm,
  ReserveBedForm,
  TransferForm,
} from "@/components/forms/allocation-forms";
import { PaymentForm } from "@/components/forms/finance-forms";
import { NoticeForm } from "@/components/forms/checkout-forms";
import {
  DocumentUploadForm,
  DocumentVerifyForm,
  PortalInviteForm,
  RejectResidentForm,
  ResidentForm,
  VerificationForm,
} from "@/components/forms/resident-forms";
import { Badge, InvoiceStatusBadge, PaymentStatusBadge, ResidentStatusBadge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";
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
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableEmpty, TableWrap } from "@/components/ui/table";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime, formatIsoDate, formatTimestampDate, todayIn } from "@/lib/domain/dates";
import {
  DOCUMENT_KIND_LABELS,
  LEDGER_ENTRY_LABELS,
  PAYMENT_METHOD_LABELS,
  STAY_EVENT_LABELS,
  type StayEventType,
} from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { listInvoices, openInvoicesFor } from "@/lib/services/billing";
import { listSellableBeds } from "@/lib/services/inventory";
import { listResidentLedger } from "@/lib/services/ledger";
import { listResidentPayments, newIdempotencyKey } from "@/lib/services/payments";
import {
  getResidentDetail,
  listResidentDocuments,
  listStayEvents,
} from "@/lib/services/residents";
import { stayHistory } from "@/lib/services/allocations";
import { isAppError } from "@/lib/errors";

export const metadata = { title: "Resident" };

export default async function ResidentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const actor = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  let detail;
  try {
    detail = await getResidentDetail(ctx, id);
  } catch (error) {
    if (isAppError(error) && (error.code === "not_found" || error.code === "forbidden")) notFound();
    throw error;
  }

  const { resident } = detail;
  const today = todayIn(actor.org.timezone);

  const [documents, events, history, ledger, invoices, payments, openInvoices] = await Promise.all([
    hasPerm(ctx, "resident:document:read") ? listResidentDocuments(ctx, id) : Promise.resolve([]),
    listStayEvents(ctx, id),
    stayHistory(db, id),
    hasPerm(ctx, "ledger:read") ? listResidentLedger(db, id) : Promise.resolve(null),
    hasPerm(ctx, "invoice:read")
      ? listInvoices(ctx, { residentId: id, pageSize: 10, status: "all" })
      : Promise.resolve(null),
    hasPerm(ctx, "payment:read") ? listResidentPayments(db, id) : Promise.resolve([]),
    hasPerm(ctx, "payment:record") ? openInvoicesFor(db, id) : Promise.resolve([]),
  ]);

  const beds = hasPerm(ctx, "allocation:create")
    ? await listSellableBeds(ctx, resident.propertyId)
    : [];

  const bedOptions = beds.map((bed) => ({
    bedId: bed.bedId,
    roomCode: bed.roomCode,
    label: bed.label,
    floor: bed.floor,
    roomType: bed.roomType,
    rentPaise: bed.bedRentPaise ?? bed.baseRentPaise,
  }));

  const bedLabel = detail.roomCode ? `${detail.roomCode}-${detail.bedLabel}` : null;
  const canAllocate = hasPerm(ctx, "allocation:create");
  const canCheckIn = hasPerm(ctx, "checkin:perform");
  const canTransfer = hasPerm(ctx, "allocation:transfer");

  return (
    <div className="space-y-5">
      {query.created === "1" ? (
        <FormAlert tone="success" title="Resident created">
          Next: upload an identity document if you need one, then reserve a bed and check them in.
        </FormAlert>
      ) : null}

      <PageHeader
        eyebrow={`${resident.code} · ${detail.propertyName}`}
        title={resident.name}
        description={`${resident.phone}${resident.email ? ` · ${resident.email}` : ""}`}
        meta={
          <>
            <ResidentStatusBadge status={resident.status} />
            {bedLabel ? (
              <Badge tone={detail.allocationStatus === "reserved" ? "warning" : "brand"}>
                {detail.allocationStatus === "reserved" ? "Holding" : "Bed"} {bedLabel}
              </Badge>
            ) : (
              <Badge tone="neutral">No bed allocated</Badge>
            )}
            {resident.verificationStatus === "verified" ? (
              <Badge tone="success" dot>
                Verified
              </Badge>
            ) : resident.verificationStatus === "failed" ? (
              <Badge tone="danger" dot>
                Verification failed
              </Badge>
            ) : (
              <Badge tone="info" dot>
                Verification pending
              </Badge>
            )}
            {resident.userId ? <Badge tone="neutral">Portal access</Badge> : null}
          </>
        }
        actions={
          <>
            {!detail.allocationId && canAllocate && resident.status !== "checked_out" ? (
              <Modal
                trigger="Reserve a bed"
                triggerVariant="primary"
                triggerSize="md"
                title="Reserve a bed"
                description="The bed is held until the expiry you choose, then released automatically."
              >
                <ReserveBedForm
                  residentId={resident.id}
                  beds={bedOptions}
                  defaultRentPaise={resident.rentPaise}
                  today={today}
                />
              </Modal>
            ) : null}

            {detail.allocationStatus === "reserved" && canCheckIn ? (
              <Modal
                trigger="Check in"
                triggerVariant="primary"
                triggerSize="md"
                title="Confirm arrival"
              >
                <CheckInForm residentId={resident.id} today={today} bedLabel={bedLabel ?? ""} />
              </Modal>
            ) : null}

            {hasPerm(ctx, "payment:record") && resident.status !== "rejected" ? (
              <Modal trigger="Record payment" triggerSize="md" title="Record a payment">
                <PaymentForm
                  residentId={resident.id}
                  residentName={resident.name}
                  today={today}
                  duesPaise={detail.balance.duesPaise}
                  openInvoices={openInvoices.map((invoice) => ({
                    id: invoice.id,
                    number: invoice.number,
                    dueDate: invoice.dueDate,
                    outstandingPaise: invoice.outstandingPaise,
                  }))}
                  idempotencyKey={newIdempotencyKey()}
                />
              </Modal>
            ) : null}
          </>
        }
      />

      <StatGrid>
        <StatTile
          label="Balance"
          value={
            detail.balance.duesPaise === 0
              ? "Settled"
              : detail.balance.duesPaise > 0
                ? formatPaise(detail.balance.duesPaise)
                : `${formatPaise(-detail.balance.duesPaise)} credit`
          }
          caption="Charges less payments across the whole stay"
          tone={detail.balance.duesPaise > 0 ? "danger" : "success"}
        />
        <StatTile
          label="Deposit held"
          value={formatPaise(detail.balance.depositHeldPaise)}
          caption="Refundable; never counted as income"
        />
        <StatTile
          label="Monthly rent"
          value={formatPaise(resident.rentPaise)}
          caption={`Billed ${resident.billingCycle}`}
        />
        <StatTile
          label={resident.checkedInAt ? "In residence since" : "Joined on"}
          value={resident.joinedAt ? formatIsoDate(resident.joinedAt) : "—"}
          caption={
            resident.checkedInAt
              ? `Checked in ${formatDateTime(resident.checkedInAt, actor.org.timezone)}`
              : "Not checked in yet"
          }
        />
      </StatGrid>

      <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr]">
        <div className="space-y-5">
          {ledger ? (
            <Card>
              <CardHeader
                title="Statement"
                description="Every charge, payment, deduction and correction, oldest first. Corrections are posted as new entries; nothing is edited away."
                actions={
                  <ButtonLink href={`/api/exports/ledger?residentId=${resident.id}`} size="sm">
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    CSV
                  </ButtonLink>
                }
              />
              <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH>Date</TH>
                      <TH>Entry</TH>
                      <TH numeric>Charge</TH>
                      <TH numeric>Credit</TH>
                      <TH numeric>Balance</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {ledger.rows.length === 0 ? (
                      <TableEmpty colSpan={5}>
                        Nothing posted yet. The first invoice will appear here.
                      </TableEmpty>
                    ) : (
                      ledger.rows.map((entry) => (
                        <TR key={entry.id}>
                          <TD>{formatTimestampDate(entry.occurredAt, actor.org.timezone)}</TD>
                          <TD>
                            <span className="block text-ink">{entry.description}</span>
                            <span className="text-[0.75rem] text-ink-subtle">
                              {LEDGER_ENTRY_LABELS[entry.type]}
                              {entry.isDeposit ? " · deposit account" : ""}
                              {entry.reason ? ` · ${entry.reason}` : ""}
                            </span>
                          </TD>
                          <TD numeric>{entry.debitPaise ? formatPaise(entry.debitPaise) : "—"}</TD>
                          <TD numeric>{entry.creditPaise ? formatPaise(entry.creditPaise) : "—"}</TD>
                          <TD numeric>{entry.isDeposit ? "—" : formatPaise(entry.runningPaise)}</TD>
                        </TR>
                      ))
                    )}
                  </TBody>
                </Table>
              </TableWrap>
              <div className="border-t border-line px-4 py-2.5 text-[0.75rem] text-ink-muted sm:px-5">
                Outstanding {formatPaise(ledger.duesPaise)} · deposit held{" "}
                {formatPaise(ledger.depositHeldPaise)}
              </div>
            </Card>
          ) : null}

          {invoices ? (
            <Card>
              <CardHeader
                title="Invoices"
                description="Most recent first."
                actions={
                  <ButtonLink href={`/app/finance/invoices?q=${resident.code}`} size="sm">
                    All invoices
                  </ButtonLink>
                }
              />
              <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH>Number</TH>
                      <TH>Period</TH>
                      <TH>Due</TH>
                      <TH numeric>Total</TH>
                      <TH numeric>Outstanding</TH>
                      <TH>Status</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {invoices.rows.length === 0 ? (
                      <TableEmpty colSpan={6}>No invoices yet.</TableEmpty>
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
                          <TD>{invoice.cycleKey}</TD>
                          <TD>{formatIsoDate(invoice.dueDate)}</TD>
                          <TD numeric>{formatPaise(invoice.totalPaise)}</TD>
                          <TD numeric>{formatPaise(invoice.outstandingPaise)}</TD>
                          <TD>
                            <InvoiceStatusBadge status={invoice.status} overdue={invoice.overdue} />
                          </TD>
                        </TR>
                      ))
                    )}
                  </TBody>
                </Table>
              </TableWrap>
            </Card>
          ) : null}

          {payments.length > 0 ? (
            <Card>
              <CardHeader title="Receipts" description="Every payment recorded for this resident." />
              <TableWrap>
                <Table>
                  <THead>
                    <TR>
                      <TH>Receipt</TH>
                      <TH>Received</TH>
                      <TH>Method</TH>
                      <TH numeric>Amount</TH>
                      <TH>Status</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {payments.map((payment) => (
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
                            <span className="text-ink-subtle">Pending</span>
                          )}
                          {payment.isDeposit ? (
                            <span className="block text-[0.75rem] text-ink-subtle">Deposit</span>
                          ) : null}
                        </TD>
                        <TD>{formatTimestampDate(payment.receivedAt, actor.org.timezone)}</TD>
                        <TD>{PAYMENT_METHOD_LABELS[payment.method]}</TD>
                        <TD numeric>{formatPaise(payment.amountPaise)}</TD>
                        <TD>
                          <PaymentStatusBadge status={payment.status} />
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TableWrap>
            </Card>
          ) : null}
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader
              title="Profile"
              actions={
                hasPerm(ctx, "resident:update") ? (
                  <Modal trigger="Edit" title={`Edit ${resident.name}`} width="lg">
                    <ResidentForm
                      propertyId={resident.propertyId}
                      propertyName={detail.propertyName}
                      resident={{
                        id: resident.id,
                        name: resident.name,
                        phone: resident.phone,
                        email: resident.email,
                        gender: resident.gender,
                        dateOfBirth: resident.dateOfBirth,
                        permanentAddress: resident.permanentAddress,
                        emergencyContactName: resident.emergencyContactName,
                        emergencyContactPhone: resident.emergencyContactPhone,
                        emergencyContactRelation: resident.emergencyContactRelation,
                        rentPaise: resident.rentPaise,
                        depositPaise: resident.depositPaise,
                        billingCycle: resident.billingCycle,
                        joinedAt: resident.joinedAt,
                      }}
                    />
                  </Modal>
                ) : null
              }
            />
            <CardBody>
              <DescriptionList>
                <DescriptionItem label="Gender">{resident.gender ?? "—"}</DescriptionItem>
                <DescriptionItem label="Date of birth">
                  {resident.dateOfBirth ? formatIsoDate(resident.dateOfBirth) : "—"}
                </DescriptionItem>
                <DescriptionItem label="Emergency contact">
                  {resident.emergencyContactName ? (
                    <>
                      {resident.emergencyContactName}
                      <span className="block text-[0.75rem] text-ink-muted">
                        {resident.emergencyContactPhone} · {resident.emergencyContactRelation}
                      </span>
                    </>
                  ) : (
                    "—"
                  )}
                </DescriptionItem>
                <DescriptionItem label="Agreement">
                  {resident.agreementAcceptedAt
                    ? formatDateTime(resident.agreementAcceptedAt, actor.org.timezone)
                    : "Not accepted yet"}
                </DescriptionItem>
                <DescriptionItem label="Permanent address" wide>
                  {resident.permanentAddress ?? "—"}
                </DescriptionItem>
                {resident.openingBalancePaise !== 0 ? (
                  <DescriptionItem label="Opening balance" wide>
                    {formatPaise(resident.openingBalancePaise)}
                    <span className="block text-[0.75rem] text-ink-muted">
                      {resident.openingBalanceNote ?? "Carried over at migration"}
                    </span>
                  </DescriptionItem>
                ) : null}
              </DescriptionList>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                {hasPerm(ctx, "resident:verify") ? (
                  <Modal
                    trigger="Verification"
                    triggerSize="sm"
                    title="Record a verification outcome"
                    width="sm"
                  >
                    <VerificationForm
                      residentId={resident.id}
                      current={resident.verificationStatus}
                      note={resident.verificationNote}
                    />
                  </Modal>
                ) : null}

                {hasPerm(ctx, "resident:invite") && !resident.userId ? (
                  <Modal trigger="Portal access" triggerSize="sm" title="Give portal access" width="sm">
                    <PortalInviteForm residentId={resident.id} email={resident.email} />
                  </Modal>
                ) : null}

                {detail.allocationStatus === "active" && canTransfer ? (
                  <Modal trigger="Transfer" triggerSize="sm" title="Transfer to another bed">
                    <TransferForm
                      residentId={resident.id}
                      beds={bedOptions}
                      today={today}
                      currentBed={bedLabel ?? ""}
                    />
                  </Modal>
                ) : null}

                {detail.allocationStatus === "reserved" && hasPerm(ctx, "allocation:cancel") ? (
                  <Modal trigger="Release hold" triggerSize="sm" title="Release this hold" width="sm">
                    <CancelHoldForm residentId={resident.id} allocationId={detail.allocationId!} />
                  </Modal>
                ) : null}

                {resident.status === "active" && hasPerm(ctx, "checkout:create") ? (
                  <Modal trigger="Give notice" triggerSize="sm" title="Record notice to vacate">
                    <NoticeForm residentId={resident.id} today={today} />
                  </Modal>
                ) : null}

                {(resident.status === "onboarding" || resident.status === "reserved") &&
                hasPerm(ctx, "resident:update") ? (
                  <Modal
                    trigger="Reject"
                    triggerSize="sm"
                    triggerVariant="ghost"
                    title="Reject this application"
                    width="sm"
                  >
                    <RejectResidentForm residentId={resident.id} />
                  </Modal>
                ) : null}
              </div>
            </CardBody>
          </Card>

          {hasPerm(ctx, "resident:document:read") ? (
            <Card>
              <CardHeader
                title="Documents"
                description="Private to authorised staff. Each view is written to the audit trail."
                actions={
                  hasPerm(ctx, "resident:document:manage") ? (
                    <Modal trigger="Upload" triggerSize="sm" title="Upload a document" width="sm">
                      <DocumentUploadForm residentId={resident.id} />
                    </Modal>
                  ) : null
                }
              />
              {documents.length === 0 ? (
                <EmptyState
                  icon={<FileText className="h-4 w-4" aria-hidden="true" />}
                  title="No documents"
                  description="An identity document is optional and is never required without a lawful basis."
                />
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {documents.map((document) => (
                    <li key={document.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 sm:px-5">
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/api/documents/${document.id}`}
                          className="block truncate text-[0.8125rem] font-medium text-brand-text hover:underline"
                        >
                          {document.fileName}
                        </Link>
                        <p className="text-[0.75rem] text-ink-subtle">
                          {DOCUMENT_KIND_LABELS[document.kind]} ·{" "}
                          {Math.round(document.sizeBytes / 1024)} KB ·{" "}
                          {formatDateTime(document.createdAt, actor.org.timezone)}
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
                      {hasPerm(ctx, "resident:verify") ? (
                        <DocumentVerifyForm
                          documentId={document.id}
                          residentId={resident.id}
                          status={document.verificationStatus}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Stay history" description="Beds held, with dates." />
            <TableWrap>
              <Table>
                <THead>
                  <TR>
                    <TH>Bed</TH>
                    <TH>From</TH>
                    <TH>To</TH>
                    <TH numeric>Rent</TH>
                  </TR>
                </THead>
                <TBody>
                  {history.length === 0 ? (
                    <TableEmpty colSpan={4}>No bed has been allocated yet.</TableEmpty>
                  ) : (
                    history.map((row) => (
                      <TR key={row.allocation.id}>
                        <TD>
                          {row.roomCode}-{row.bedLabel}
                          <span className="block text-[0.75rem] text-ink-subtle">
                            {row.allocation.status}
                          </span>
                        </TD>
                        <TD>{formatIsoDate(row.allocation.startDate)}</TD>
                        <TD>
                          {row.allocation.endDate ? formatIsoDate(row.allocation.endDate) : "Current"}
                        </TD>
                        <TD numeric>{formatPaise(row.allocation.rentPaise)}</TD>
                      </TR>
                    ))
                  )}
                </TBody>
              </Table>
            </TableWrap>
          </Card>

          <Card>
            <CardHeader title="Timeline" description="What happened, when, and who did it." />
            <ol className="divide-y divide-[var(--border)]">
              {events.map((event) => (
                <li key={event.id} className="px-4 py-2.5 sm:px-5">
                  <p className="text-[0.8125rem] font-medium text-ink">
                    {STAY_EVENT_LABELS[event.type as StayEventType] ?? event.type}
                  </p>
                  {event.note ? (
                    <p className="text-[0.8125rem] text-ink-muted">{event.note}</p>
                  ) : null}
                  <p className="mt-0.5 text-[0.75rem] text-ink-subtle">
                    {formatDateTime(event.occurredAt, actor.org.timezone)}
                    {event.actorName ? ` · ${event.actorName}` : ""}
                  </p>
                </li>
              ))}
            </ol>
          </Card>

          {hasPerm(ctx, "audit:read") ? (
            <Card>
              <CardBody>
                <div className="flex items-start gap-3">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                  <p className="text-[0.8125rem] text-ink-muted">
                    Every change to this record is in the{" "}
                    <Link
                      href={`/app/settings/audit?entity=resident&entityId=${resident.id}`}
                      className="font-medium text-brand-text hover:underline"
                    >
                      audit trail
                    </Link>
                    , including who read a document.
                  </p>
                </div>
              </CardBody>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
