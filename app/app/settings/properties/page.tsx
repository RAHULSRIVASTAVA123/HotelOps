import { Plus } from "lucide-react";

import { ArchivePropertyForm, PropertyForm } from "@/components/forms/property-form";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/surface";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { BILLING_CYCLE_LABELS } from "@/lib/domain/enums";
import { formatPaise } from "@/lib/domain/money";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { capacityByProperty, listProperties, occupancyRate } from "@/lib/services/properties";
import { subscriptionOverview } from "@/lib/services/subscriptions";

export const metadata = { title: "Properties" };

export default async function PropertiesSettingsPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  const properties = await listProperties(ctx);
  const capacity = await capacityByProperty(
    db,
    properties.map((property) => property.id),
  );
  const subscription = hasPerm(ctx, "subscription:read")
    ? await subscriptionOverview(ctx)
    : null;

  const canCreate = hasPerm(ctx, "property:create");
  const canManage = hasPerm(ctx, "property:manage");
  const liveCount = properties.filter((property) => !property.archivedAt).length;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Settings"
        title="Properties"
        description="Each property carries its own billing cycle, notice period and fee policy. Archiving keeps the history."
        actions={
          <>
            <ButtonLink href="/app/settings">Back to settings</ButtonLink>
            {canCreate ? (
              <Modal
                trigger={
                  <>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Add property
                  </>
                }
                triggerVariant="primary"
                triggerSize="md"
                title="Add a property"
                width="lg"
              >
                <PropertyForm />
              </Modal>
            ) : null}
          </>
        }
        meta={
          subscription ? (
            <Badge tone={liveCount >= subscription.subscription.propertyQuota ? "warning" : "neutral"}>
              {liveCount} of {subscription.subscription.propertyQuota} on the{" "}
              {subscription.planName} plan
            </Badge>
          ) : null
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {properties.map((property) => {
          const stats = capacity.get(property.id);
          return (
            <Card key={property.id}>
              <CardHeader
                title={
                  <span className="flex items-center gap-2">
                    {property.name}
                    <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[0.6875rem] text-ink-muted">
                      {property.code}
                    </span>
                    {property.archivedAt ? <Badge tone="neutral">Archived</Badge> : null}
                  </span>
                }
                description={[property.addressLine, property.city, property.pincode]
                  .filter(Boolean)
                  .join(", ")}
                actions={
                  canManage ? (
                    <>
                      <Modal trigger="Edit" title={`Edit ${property.name}`} width="lg">
                        <PropertyForm
                          property={{
                            id: property.id,
                            name: property.name,
                            code: property.code,
                            addressLine: property.addressLine,
                            city: property.city,
                            state: property.state,
                            pincode: property.pincode,
                            contactPhone: property.contactPhone,
                            contactEmail: property.contactEmail,
                            billingCycle: property.billingCycle,
                            billingAnchorDay: property.billingAnchorDay,
                            noticePeriodDays: property.noticePeriodDays,
                            graceDays: property.graceDays,
                            lateFeePaise: property.lateFeePaise,
                            lateFeePercentBps: property.lateFeePercentBps,
                            securityDepositPaise: property.securityDepositPaise,
                            amenities: property.amenities,
                          }}
                        />
                      </Modal>
                      <Modal
                        trigger={property.archivedAt ? "Restore" : "Archive"}
                        triggerVariant="ghost"
                        title={property.archivedAt ? "Restore property" : "Archive property"}
                        width="sm"
                      >
                        <ArchivePropertyForm
                          propertyId={property.id}
                          archived={Boolean(property.archivedAt)}
                        />
                      </Modal>
                    </>
                  ) : null
                }
              />
              <CardBody>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[0.8125rem] sm:grid-cols-3">
                  <div>
                    <dt className="text-ink-subtle">Beds</dt>
                    <dd className="text-ink tabular">{stats?.beds ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-subtle">Occupancy</dt>
                    <dd className="text-ink tabular">
                      {stats ? `${occupancyRate(stats)}%` : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-subtle">Sellable</dt>
                    <dd className="text-ink tabular">{stats?.vacant ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-subtle">Billing</dt>
                    <dd className="text-ink">
                      {BILLING_CYCLE_LABELS[property.billingCycle]}, day{" "}
                      {property.billingAnchorDay}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-subtle">Notice</dt>
                    <dd className="text-ink">{property.noticePeriodDays} days</dd>
                  </div>
                  <div>
                    <dt className="text-ink-subtle">Deposit</dt>
                    <dd className="text-ink tabular">
                      {formatPaise(property.securityDepositPaise)}
                    </dd>
                  </div>
                </dl>

                {property.amenities.length > 0 ? (
                  <ul className="mt-3 flex flex-wrap gap-1.5">
                    {property.amenities.map((amenity) => (
                      <li
                        key={amenity}
                        className="rounded-full border border-line bg-surface-subtle px-2 py-0.5 text-[0.6875rem] text-ink-muted"
                      >
                        {amenity}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </CardBody>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
