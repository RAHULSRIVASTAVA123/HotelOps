import type { ReactNode } from "react";

import { cn } from "@/lib/cn";
import {
  BED_STATE_LABELS,
  CHECKOUT_STATUS_LABELS,
  INVOICE_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  RESIDENT_STATUS_LABELS,
  ROLE_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  type BedState,
  type CheckoutStatus,
  type InvoiceStatus,
  type PaymentStatus,
  type ResidentStatus,
  type RoleName,
  type TicketPriority,
  type TicketStatus,
} from "@/lib/domain/enums";

export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";

const TONES: Record<BadgeTone, string> = {
  neutral: "bg-neutral-soft text-ink-muted border-neutral-border",
  brand: "bg-brand-soft text-brand-text border-brand-border",
  success: "bg-success-soft text-success border-success-border",
  warning: "bg-warning-soft text-warning border-warning-border",
  danger: "bg-danger-soft text-danger border-danger-border",
  info: "bg-info-soft text-info border-info-border",
};

const DOTS: Record<BadgeTone, string> = {
  neutral: "bg-ink-subtle",
  brand: "bg-brand",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

/**
 * Status is always carried by the text; the colour and the dot are secondary
 * cues so the meaning survives a monochrome print or colour blindness.
 */
export function Badge({
  children,
  tone = "neutral",
  dot = false,
  className,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium leading-5",
        TONES[tone],
        className,
      )}
    >
      {dot ? <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOTS[tone])} /> : null}
      {children}
    </span>
  );
}

export const BED_STATE_TONES: Record<BedState, BadgeTone> = {
  vacant: "success",
  reserved: "warning",
  occupied: "brand",
  cleaning: "info",
  maintenance: "danger",
  blocked: "neutral",
};

export function BedStateBadge({ state }: { state: BedState }) {
  return (
    <Badge tone={BED_STATE_TONES[state]} dot>
      {BED_STATE_LABELS[state]}
    </Badge>
  );
}

const RESIDENT_TONES: Record<ResidentStatus, BadgeTone> = {
  onboarding: "info",
  reserved: "warning",
  active: "success",
  notice: "warning",
  checked_out: "neutral",
  rejected: "danger",
};

export function ResidentStatusBadge({ status }: { status: ResidentStatus }) {
  return <Badge tone={RESIDENT_TONES[status]} dot>{RESIDENT_STATUS_LABELS[status]}</Badge>;
}

const INVOICE_TONES: Record<InvoiceStatus, BadgeTone> = {
  draft: "neutral",
  issued: "info",
  part_paid: "warning",
  paid: "success",
  void: "neutral",
};

export function InvoiceStatusBadge({
  status,
  overdue = false,
}: {
  status: InvoiceStatus;
  overdue?: boolean;
}) {
  if (overdue && (status === "issued" || status === "part_paid")) {
    return (
      <Badge tone="danger" dot>
        Overdue
      </Badge>
    );
  }
  return <Badge tone={INVOICE_TONES[status]} dot>{INVOICE_STATUS_LABELS[status]}</Badge>;
}

const PAYMENT_TONES: Record<PaymentStatus, BadgeTone> = {
  pending: "warning",
  succeeded: "success",
  failed: "danger",
  reversed: "neutral",
};

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  return <Badge tone={PAYMENT_TONES[status]} dot>{PAYMENT_STATUS_LABELS[status]}</Badge>;
}

const TICKET_TONES: Record<TicketStatus, BadgeTone> = {
  open: "info",
  assigned: "brand",
  in_progress: "brand",
  resolved: "success",
  closed: "neutral",
  reopened: "warning",
};

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  return <Badge tone={TICKET_TONES[status]} dot>{TICKET_STATUS_LABELS[status]}</Badge>;
}

const PRIORITY_TONES: Record<TicketPriority, BadgeTone> = {
  low: "neutral",
  normal: "info",
  high: "warning",
  emergency: "danger",
};

export function PriorityBadge({ priority }: { priority: TicketPriority }) {
  return (
    <Badge tone={PRIORITY_TONES[priority]} dot={priority !== "normal"}>
      {TICKET_PRIORITY_LABELS[priority]}
    </Badge>
  );
}

const CHECKOUT_TONES: Record<CheckoutStatus, BadgeTone> = {
  notice: "warning",
  inspected: "info",
  disputed: "danger",
  approved: "brand",
  completed: "success",
  cancelled: "neutral",
};

export function CheckoutStatusBadge({ status }: { status: CheckoutStatus }) {
  return <Badge tone={CHECKOUT_TONES[status]} dot>{CHECKOUT_STATUS_LABELS[status]}</Badge>;
}

export function RoleBadge({ role }: { role: RoleName }) {
  return <Badge tone="neutral">{ROLE_LABELS[role]}</Badge>;
}
