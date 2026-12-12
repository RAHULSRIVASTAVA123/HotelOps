import { notFound } from "next/navigation";

import { ResidentForm } from "@/components/forms/resident-forms";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/surface";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { getProperty } from "@/lib/services/properties";

export const metadata = { title: "Add resident" };

export default async function NewResidentPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));

  if (!hasPerm(ctx, "resident:create")) notFound();
  if (!actor.activePropertyId) notFound();

  const property = await getProperty(ctx, actor.activePropertyId);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Onboarding"
        title="Add a resident"
        description="Step one of three: the profile. Documents and a bed come next, and the record is saved at each step so an interrupted onboarding can be picked up later."
        actions={<ButtonLink href="/app/residents">Back to residents</ButtonLink>}
      />

      <div className="grid gap-5 lg:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardHeader title="Resident details" description={`Joining ${property.name}`} />
          <CardBody>
            <ResidentForm
              propertyId={property.id}
              propertyName={property.name}
              defaultDepositPaise={property.securityDepositPaise}
            />
          </CardBody>
        </Card>

        <Card className="h-fit">
          <CardHeader title="What happens next" />
          <CardBody>
            <ol className="space-y-3 text-[0.8125rem] text-ink-muted">
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[0.6875rem] font-semibold text-brand-text">
                  1
                </span>
                <span>
                  <span className="font-medium text-ink">Profile</span> — saved as soon as you
                  submit this form. A matching phone number is flagged before anything is written.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[0.6875rem] font-semibold text-ink-muted">
                  2
                </span>
                <span>
                  <span className="font-medium text-ink">Documents</span> — upload an identity proof
                  and record the verification outcome. A failed check can be retried.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[0.6875rem] font-semibold text-ink-muted">
                  3
                </span>
                <span>
                  <span className="font-medium text-ink">Bed and check-in</span> — reserve a bed,
                  then confirm arrival. Billing starts from the check-in date, not the reservation.
                </span>
              </li>
            </ol>

            <p className="mt-4 border-t border-line pt-3 text-[0.75rem] text-ink-subtle">
              Collect only what you need. An identity document is optional here and is never
              required without a lawful basis.
            </p>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
