import { Check, Download } from "lucide-react";

import { PlanChangeForm } from "@/components/forms/ops-forms";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/surface";
import { StatGrid, StatTile } from "@/components/ui/stat";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { featureLabel, listPlans } from "@/lib/services/plans";
import { subscriptionOverview } from "@/lib/services/subscriptions";

export const metadata = { title: "Plan and usage" };

export default async function PlanPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (!hasPerm(ctx, "subscription:read")) {
    return (
      <EmptyState
        title="Plan details are not part of your role"
        description="Ask an owner if you need to see or change the subscription."
      />
    );
  }

  const [overview, plans] = await Promise.all([subscriptionOverview(ctx), listPlans(db)]);
  const canChange = hasPerm(ctx, "subscription:manage");

  const bedUsage = Math.round((overview.bedsUsed / overview.subscription.bedQuota) * 100);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Settings"
        title="Plan and usage"
        description="Capacity and the advanced finance surface are what a plan changes. Security, resident records, the audit trail and data export are never gated."
        actions={
          <>
            <ButtonLink href="/app/settings">Back to settings</ButtonLink>
            <ButtonLink href="/api/exports/organisation" variant="secondary">
              <Download className="h-4 w-4" aria-hidden="true" />
              Export everything
            </ButtonLink>
          </>
        }
        meta={
          <Badge
            tone={
              overview.subscription.status === "active"
                ? "success"
                : overview.subscription.status === "trialing"
                  ? "info"
                  : "warning"
            }
          >
            {overview.planName} · {overview.subscription.status}
          </Badge>
        }
      />

      {!overview.writable ? (
        <FormAlert tone="warning" title="This account is read-only">
          {overview.statusNote} Choose a plan to start writing again — nothing has been deleted.
        </FormAlert>
      ) : overview.subscription.status !== "active" ? (
        <FormAlert tone="info">{overview.statusNote}</FormAlert>
      ) : null}

      <StatGrid>
        <StatTile
          label="Beds used"
          value={`${overview.bedsUsed} / ${overview.subscription.bedQuota}`}
          caption={`${bedUsage}% of the plan's capacity`}
          tone={bedUsage > 90 ? "warning" : "neutral"}
        />
        <StatTile
          label="Properties"
          value={`${overview.propertiesUsed} / ${overview.subscription.propertyQuota}`}
          caption="Archived properties do not count"
        />
        <StatTile
          label="Residents in residence"
          value={overview.residentsActive}
          caption="Residents never pay for access"
        />
        <StatTile
          label={overview.subscription.status === "trialing" ? "Trial ends" : "Renews"}
          value={
            overview.subscription.trialEndsAt
              ? formatDateTime(overview.subscription.trialEndsAt, actor.org.timezone)
              : overview.subscription.currentPeriodEnd
                ? formatDateTime(overview.subscription.currentPeriodEnd, actor.org.timezone)
                : "—"
          }
          caption={overview.statusNote}
        />
      </StatGrid>

      <Card>
        <CardHeader
          title="Plans"
          description="Prices exclude applicable taxes and the payment provider's own charges."
        />
        <CardBody>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {plans.map((plan) => {
              const current = plan.code === overview.subscription.planCode;
              return (
                <div
                  key={plan.code}
                  className={`flex flex-col rounded-lg border p-4 ${
                    current ? "border-brand-border bg-brand-soft/40" : "border-line bg-surface-subtle"
                  }`}
                >
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-sm font-semibold text-ink">{plan.name}</h3>
                    {current ? <Badge tone="brand">Current</Badge> : null}
                  </div>
                  <p className="mt-1.5 text-xl font-semibold text-ink tabular">
                    {plan.isQuoteOnly ? "On request" : formatPaise(plan.pricePaise)}
                    {plan.isQuoteOnly ? null : (
                      <span className="text-[0.75rem] font-normal text-ink-muted"> /month</span>
                    )}
                  </p>
                  <p className="mt-1 text-[0.8125rem] text-ink-muted">{plan.blurb}</p>

                  <ul className="mt-3 flex-1 space-y-1 text-[0.75rem] text-ink-muted">
                    {plan.features.slice(0, 7).map((feature) => (
                      <li key={feature} className="flex gap-1.5">
                        <Check className="mt-0.5 h-3 w-3 shrink-0 text-success" aria-hidden="true" />
                        {featureLabel(feature)}
                      </li>
                    ))}
                  </ul>

                  <div className="mt-4">
                    {canChange && !plan.isQuoteOnly ? (
                      <PlanChangeForm
                        planCode={plan.code}
                        planName={plan.name}
                        priceLabel={formatPaise(plan.pricePaise)}
                        capacityLabel={`${plan.bedQuota} beds · ${plan.propertyQuota} ${
                          plan.propertyQuota === 1 ? "property" : "properties"
                        }`}
                        current={current}
                      />
                    ) : (
                      <p className="text-center text-[0.6875rem] text-ink-subtle">
                        {plan.isQuoteOnly
                          ? "Agreed per bed — raise a support case"
                          : `${plan.bedQuota} beds · ${plan.propertyQuota} properties`}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="If a payment fails" />
        <CardBody className="space-y-2 text-[0.8125rem] text-ink-muted">
          <p>
            The account moves to a grace period first and keeps working. After that it becomes
            read-only: everyone can still sign in, read records and export, but new writes are
            refused until a plan is chosen.
          </p>
          <p>
            Resident records, receipts and the audit trail are never withheld, and there is no
            surprise auto-renewal.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
