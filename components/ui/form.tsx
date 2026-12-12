"use client";

import { useFormStatus } from "react-dom";
import { useId, type ComponentProps, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, TriangleAlert } from "lucide-react";

import { buttonClasses, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { cn } from "@/lib/cn";

const CONTROL =
  "w-full rounded-md border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-subtle " +
  "border-line-strong transition-colors hover:border-ink-subtle " +
  "focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 " +
  "disabled:bg-surface-muted disabled:text-ink-muted aria-[invalid=true]:border-danger";

export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="block text-[0.8125rem] font-medium text-ink">
        {label}
        {required ? (
          <span className="ml-1 text-danger" aria-hidden="true">
            *
          </span>
        ) : null}
        {required ? <span className="sr-only"> (required)</span> : null}
      </label>
      {children}
      {error ? (
        <p className="flex items-start gap-1.5 text-[0.8125rem] text-danger">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p className="text-[0.8125rem] text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

interface TextInputProps extends Omit<ComponentProps<"input">, "className"> {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  className?: string;
  inputClassName?: string;
}

export function TextInput({
  label,
  hint,
  error,
  className,
  inputClassName,
  id,
  ...props
}: TextInputProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const describedBy = error || hint ? `${inputId}-help` : undefined;

  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={inputId} className="block text-[0.8125rem] font-medium text-ink">
        {label}
        {props.required ? (
          <span className="ml-1 text-danger" aria-hidden="true">
            *
          </span>
        ) : null}
        {props.required ? <span className="sr-only"> (required)</span> : null}
      </label>
      <input
        {...props}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(CONTROL, inputClassName)}
      />
      {error ? (
        <p id={describedBy} className="flex items-start gap-1.5 text-[0.8125rem] text-danger">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={describedBy} className="text-[0.8125rem] text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

interface TextAreaProps extends Omit<ComponentProps<"textarea">, "className"> {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  className?: string;
}

export function TextArea({ label, hint, error, className, id, ...props }: TextAreaProps) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error} required={props.required} className={className}>
      <textarea
        {...props}
        id={inputId}
        aria-invalid={error ? true : undefined}
        className={cn(CONTROL, "min-h-24 resize-y")}
      />
    </Field>
  );
}

interface SelectProps extends Omit<ComponentProps<"select">, "className"> {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  className?: string;
}

export function Select({ label, hint, error, className, id, children, ...props }: SelectProps) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error} required={props.required} className={className}>
      <select
        {...props}
        id={inputId}
        aria-invalid={error ? true : undefined}
        className={cn(CONTROL, "appearance-none bg-[length:16px] pr-9")}
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%237c8694' stroke-width='2'><path d='m6 9 6 6 6-6'/></svg>\")",
          backgroundRepeat: "no-repeat",
          backgroundPosition: "right 0.65rem center",
        }}
      >
        {children}
      </select>
    </Field>
  );
}

export function Checkbox({
  label,
  hint,
  className,
  id,
  ...props
}: Omit<ComponentProps<"input">, "type" | "className"> & {
  label: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <div className={cn("flex items-start gap-2.5", className)}>
      <input
        {...props}
        type="checkbox"
        id={inputId}
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-strong text-brand accent-[var(--brand)]"
      />
      <div className="min-w-0">
        <label htmlFor={inputId} className="block text-[0.8125rem] font-medium text-ink">
          {label}
        </label>
        {hint ? <p className="text-[0.8125rem] text-ink-muted">{hint}</p> : null}
      </div>
    </div>
  );
}

/** Rupee-denominated input: the symbol sits inside the control. */
export function AmountInput({
  label,
  hint,
  error,
  className,
  id,
  ...props
}: Omit<ComponentProps<"input">, "className" | "type"> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  className?: string;
}) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error} required={props.required} className={className}>
      <div className="relative">
        <span
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-muted"
          aria-hidden="true"
        >
          ₹
        </span>
        <input
          {...props}
          type="text"
          inputMode="decimal"
          id={inputId}
          aria-invalid={error ? true : undefined}
          className={cn(CONTROL, "pl-7 tabular")}
        />
      </div>
    </Field>
  );
}

export type FormAlertTone = "error" | "success" | "info" | "warning";

const ALERT_STYLES: Record<FormAlertTone, { box: string; icon: ReactNode }> = {
  error: {
    box: "border-danger-border bg-danger-soft text-danger",
    icon: <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  success: {
    box: "border-success-border bg-success-soft text-success",
    icon: <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  info: {
    box: "border-info-border bg-info-soft text-info",
    icon: <Info className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
  warning: {
    box: "border-warning-border bg-warning-soft text-warning",
    icon: <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />,
  },
};

/**
 * Form-level message. Announced politely for errors so a screen reader user
 * hears why a submission did not go through.
 */
export function FormAlert({
  tone,
  title,
  children,
  className,
}: {
  tone: FormAlertTone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const style = ALERT_STYLES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-[0.8125rem]",
        style.box,
        className,
      )}
    >
      {style.icon}
      <div className="min-w-0">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={title ? "mt-0.5" : undefined}>{children}</div> : null}
      </div>
    </div>
  );
}

/**
 * Submit button wired to the form's pending state: it disables itself and shows
 * progress, which prevents the double submissions that create duplicate records.
 */
export function SubmitButton({
  children,
  pendingLabel,
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & {
  pendingLabel?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      {...props}
      type="submit"
      disabled={pending || props.disabled}
      aria-busy={pending || undefined}
      className={buttonClasses(variant, size, className)}
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      {pending ? (pendingLabel ?? "Working…") : children}
    </button>
  );
}

export function FormRow({ className, ...props }: ComponentProps<"div">) {
  return <div {...props} className={cn("grid gap-4 sm:grid-cols-2", className)} />;
}

export function FormActions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      className={cn("flex flex-wrap items-center justify-end gap-2 pt-1", className)}
    />
  );
}
