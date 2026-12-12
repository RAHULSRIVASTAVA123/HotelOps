import { isAppError } from "@/lib/errors";

/**
 * Shape every form action returns.
 *
 * `values` carries the submitted input back to the form so that a failed
 * submission re-renders with the person's typing intact rather than an empty
 * form (UI requirement: preserve inputs after a failure).
 */
export interface FormState {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
  /** Optional payload for a successful action, e.g. a generated password. */
  result?: Record<string, string>;
}

export const idleForm: FormState = { status: "idle" };

/** Collects a FormData into plain strings, dropping files and empty keys. */
export function formValues(formData: FormData, omit: string[] = []): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (omit.includes(key) || typeof value !== "string") continue;
    if (key.startsWith("$ACTION")) continue;
    values[key] = value;
  }
  return values;
}

/** Fields that must never be echoed back into a re-rendered form. */
const SENSITIVE = ["password", "confirmPassword", "currentPassword"];

export function toFormState(error: unknown, formData?: FormData): FormState {
  const values = formData ? formValues(formData, SENSITIVE) : undefined;

  if (isAppError(error)) {
    return {
      status: "error",
      message: error.message,
      fieldErrors: error.fieldErrors,
      values,
    };
  }

  console.error("Unhandled form action error", error);
  return {
    status: "error",
    message: "Something went wrong at our end. Nothing was saved — please try again.",
    values,
  };
}

export function successForm(message: string, result?: Record<string, string>): FormState {
  return { status: "success", message, result };
}

/** Reads a checkbox from form data. */
export function checkboxValue(formData: FormData, name: string): boolean {
  const value = formData.get(name);
  return value === "on" || value === "true" || value === "1";
}

/** Reads a repeated field (multi-select, checkbox group). */
export function listValue(formData: FormData, name: string): string[] {
  return formData
    .getAll(name)
    .filter((value): value is string => typeof value === "string" && value !== "");
}
