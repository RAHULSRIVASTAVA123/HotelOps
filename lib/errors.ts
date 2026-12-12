/**
 * Application errors.
 *
 * Services throw these instead of returning loose strings so that the action
 * layer can turn them into a predictable shape for the UI: a readable message,
 * a stable code, and — for form errors — the field to highlight. Messages here
 * are written for the person on the screen, not for a log file.
 */

export type ErrorCode =
  | "validation_failed"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "quota_exceeded"
  | "entitlement_required"
  | "subscription_inactive"
  | "unexpected";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fieldErrors?: Record<string, string>;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    options?: { status?: number; fieldErrors?: Record<string, string>; details?: Record<string, unknown> },
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = options?.status ?? 400;
    this.fieldErrors = options?.fieldErrors;
    this.details = options?.details;
  }
}

export class ValidationError extends AppError {
  constructor(message = "Please check the highlighted fields.", fieldErrors?: Record<string, string>) {
    super("validation_failed", message, { status: 422, fieldErrors });
  }
}

export class AuthenticationError extends AppError {
  constructor(message = "Please sign in to continue.") {
    super("unauthenticated", message, { status: 401 });
  }
}

export class AuthorizationError extends AppError {
  constructor(message = "Your role does not have access to this action.", details?: Record<string, unknown>) {
    super("forbidden", message, { status: 403, details });
  }
}

export class NotFoundError extends AppError {
  constructor(message = "That record no longer exists.") {
    super("not_found", message, { status: 404 });
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("conflict", message, { status: 409, details });
  }
}

export class QuotaError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("quota_exceeded", message, { status: 402, details });
  }
}

export class EntitlementError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("entitlement_required", message, { status: 402, details });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/** Shape returned by every server action. */
export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | {
      ok: false;
      error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string> };
    };

export function toActionError(error: unknown): Extract<ActionResult, { ok: false }> {
  if (isAppError(error)) {
    return {
      ok: false,
      error: { code: error.code, message: error.message, fieldErrors: error.fieldErrors },
    };
  }

  // Anything unmapped is a bug: keep the detail in the server log and show the
  // person something they can act on.
  console.error("Unhandled action error", error);
  return {
    ok: false,
    error: {
      code: "unexpected",
      message: "Something went wrong at our end. Your input has been kept — please try again.",
    },
  };
}
