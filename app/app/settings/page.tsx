import Link from "next/link";
import { Building2, CreditCard, ScrollText, ShieldCheck, UserRound } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardBody,
  CardHeader,
  DescriptionItem,
  DescriptionList,
  PageHeader,
} from "@/components/ui/surface";
import { requireMember } from "@/lib/auth/context";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/domain/dates";
import { ORG_MODE_LABELS, ROLE_LABELS } from "@/lib/domain/enums";
import { actorFromSession, hasPerm, serviceContext } from "@/lib/services/context";
import { activeSupportGrants } from "@/lib/services/support";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const actor = await requireMember();
  const db = await getDb();
  const ctx = serviceContext(db, actorFromSession(actor));
  const grants = await activeSupportGrants(ctx);

  const sections = [
    {
      href: "/app/settings/properties",
      icon: Building2,
      title: "Properties",
      description: "Addresses, billing cycle, notice period, late fees and deposits.",
      visible: hasPerm(ctx, "property:read"),
    },
    {
      href: "/app/settings/plan",
      icon: CreditCard,
      title: "Plan and usage",
      description: "What the plan covers, what you are using, and how to change it.",
      visible: hasPerm(ctx, "subscription:read"),
    },
    {
      href: "/app/settings/audit",
      icon: ScrollText,
      title: "Audit trail",
      description: "Who changed what, when, and why — including document views.",
      visible: hasPerm(ctx, "audit:read"),
    },
    {
      href: "/app/settings/sessions",
      icon: UserRound,
      title: "Your account",
      description: "Devices signed in to your account, and how to end them.",
      visible: true,
    },
  ].filter((section) => section.visible);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Administration" title="Settings" />

      <Card>
        <CardHeader title="Organisation" />
        <CardBody>
          <DescriptionList>
            <DescriptionItem label="Name">{actor.org.name}</DescriptionItem>
            <DescriptionItem label="Type">{ORG_MODE_LABELS[actor.org.mode]}</DescriptionItem>
            <DescriptionItem label="Timezone">{actor.org.timezone}</DescriptionItem>
            <DescriptionItem label="Your role">
              {ROLE_LABELS[actor.membership.role]}
            </DescriptionItem>
            <DescriptionItem label="Properties in your access" wide>
              {actor.properties.map((property) => property.name).join(", ") || "None"}
            </DescriptionItem>
          </DescriptionList>
        </CardBody>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        {sections.map((section) => (
          <Link
            key={section.href}
            href={section.href}
            className="rounded-lg border border-line bg-surface p-4 shadow-ambient transition-colors hover:border-brand-border hover:bg-brand-soft/30"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-surface-muted text-ink-muted">
              <section.icon className="h-4 w-4" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-semibold text-ink">{section.title}</p>
            <p className="mt-1 text-[0.8125rem] text-ink-muted">{section.description}</p>
          </Link>
        ))}
      </div>

      <Card>
        <CardHeader
          title="Support access"
          description="Our support team cannot see your data unless a named operator is granted time-limited access, which is recorded here and in your audit trail."
        />
        <CardBody>
          {grants.length === 0 ? (
            <p className="flex items-center gap-2 text-[0.8125rem] text-ink-muted">
              <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
              Nobody from support currently has access to this organisation.
            </p>
          ) : (
            <ul className="space-y-2">
              {grants.map((row) => (
                <li
                  key={row.grant.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-border bg-warning-soft px-3 py-2"
                >
                  <div>
                    <p className="text-[0.8125rem] font-medium text-ink">{row.operatorName}</p>
                    <p className="text-[0.75rem] text-ink-muted">{row.grant.reason}</p>
                  </div>
                  <Badge tone="warning">
                    Until {formatDateTime(row.grant.expiresAt, actor.org.timezone)}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
