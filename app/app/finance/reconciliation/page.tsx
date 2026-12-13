import Link from "next/link";
import { Scale } from "lucide-react";

import { ConfirmActionForm } from "@/components/forms/common";
import { PaymentStatusBadge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { TBody, TD, TH, THead, TR, Table, TableWrap } from "@/components/ui/table";
import { reconcilePaymentAction } from "@/lib/actions/finance";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatTimestampDate } from "@/lib/domain/dates";
import { PAYMENT_METHOD_LABELS } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { reconciliationBuckets } from "@/lib/services/payments";

export const metadata = { title: "Reconciliation" };

export default async function ReconciliationPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (!hasPerm(ctx, "payment:reconcile")) {
    return (
      <EmptyState
        title="Reconciliation is not part of your role"
        description="Ask an owner or accountant if you need access to settlement matching."
      />
    );
  }

  const propertyId = actor.activePropertyId;
  if (!propertyId) {
    return <EmptyState title="No property selected" description="Choose a property first." />;
  }

  const { buckets, grossPaise, feePaise, netPaise } = await reconciliationBuckets(ctx, [propertyId]);
  const total = buckets.reduce((count, bucket) => count + bucket.rows.length, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Finance"
        title="Reconciliation"
        description="Money that needs a human decision, grouped by why. Nothing here is corrected automatically."
      />

      <StatGrid>
        <StatTile
          label="Online received (gross)"
          value={formatPaise(grossPaise)}
          caption="Before the provider's fee"
        />
        <StatTile
          label="Provider fees"
          value={formatPaise(feePaise)}
          caption="Deducted before settlement"
        />
        <StatTile
          label="Expected in the bank (net)"
          value={formatPaise(netPaise)}
          caption="Gross less fees; compare against the statement"
          tone="brand"
        />
        <StatTile
          label="Needing attention"
          value={total}
          caption="Rows across the groups below"
          tone={total > 0 ? "warning" : "success"}
        />
      </StatGrid>

      {buckets.map((bucket) => (
        <Card key={bucket.label}>
          <CardHeader
            title={`${bucket.label} (${bucket.rows.length})`}
            description={bucket.description}
          />
          {bucket.rows.length === 0 ? (
            <CardBody className="text-[0.8125rem] text-ink-muted">Nothing here.</CardBody>
          ) : (
            <TableWrap>
              <Table>
                <THead>
                  <TR>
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
                  {bucket.rows.map((payment) => (
                    <TR key={`${bucket.label}-${payment.id}`}>
                      <TD>
                        <Link
                          href={`/app/residents/${payment.residentId}`}
                          className="text-ink hover:underline"
                        >
                          {payment.residentName}
                        </Link>
                        <span className="block text-[0.75rem] text-ink-subtle">
                          {payment.receiptNumber ?? payment.providerPaymentId ?? payment.residentCode}
                        </span>
                      </TD>
                      <TD>{formatTimestampDate(payment.receivedAt, actor.org.timezone)}</TD>
                      <TD>{PAYMENT_METHOD_LABELS[payment.method]}</TD>
                      <TD numeric>{formatPaise(payment.amountPaise)}</TD>
                      <TD numeric>
                        {payment.isDeposit ? "Held" : formatPaise(payment.allocatedPaise)}
                      </TD>
                      <TD>
                        <PaymentStatusBadge status={payment.status} />
                      </TD>
                      <TD>
                        {payment.status === "succeeded" && !payment.reconciledAt ? (
                          <Modal
                            trigger="Match"
                            triggerSize="sm"
                            title="Mark as reconciled"
                            width="sm"
                          >
                            <ConfirmActionForm
                              action={reconcilePaymentAction}
                              values={{ paymentId: payment.id }}
                              label="Mark reconciled"
                              reasonLabel="Note"
                              reasonPlaceholder="Matched to the HDFC statement line for 12 Dec"
                              description="Records that a person has checked this payment against the bank or provider statement."
                            />
                          </Modal>
                        ) : null}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TableWrap>
          )}
        </Card>
      ))}

      <Card>
        <CardBody>
          <div className="flex items-start gap-3">
            <Scale className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle" aria-hidden="true" />
            <p className="text-[0.8125rem] text-ink-muted">
              A payment started online stays pending until the provider confirms it — a screenshot
              from a resident is not confirmation. Repeat callbacks for the same payment are
              recognised and do not create a second receipt.
            </p>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
