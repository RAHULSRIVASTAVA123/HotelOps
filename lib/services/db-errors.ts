/**
 * Both drivers surface Postgres errors differently, so constraint violations
 * are detected here rather than in each service.
 */

const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as { code?: unknown; cause?: unknown };
  if (typeof candidate.code === "string") return candidate.code;
  if (candidate.cause) return errorCode(candidate.cause);
  return undefined;
}

/**
 * Drizzle wraps a driver error in its own ("Failed query: ..."), and the
 * constraint name lives on the cause, so the whole chain is searched.
 */
function errorMessage(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;

  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (typeof current === "string") {
      parts.push(current);
      break;
    }
    if (current instanceof Error) {
      parts.push(current.message);
      const detail = (current as { detail?: unknown }).detail;
      const constraint = (current as { constraint_name?: unknown; constraint?: unknown });
      if (typeof detail === "string") parts.push(detail);
      if (typeof constraint.constraint_name === "string") parts.push(constraint.constraint_name);
      if (typeof constraint.constraint === "string") parts.push(constraint.constraint);
      current = current.cause;
      continue;
    }
    break;
  }

  return parts.join(" | ");
}

export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const code = errorCode(error);
  const message = errorMessage(error);
  const isUnique = code === UNIQUE_VIOLATION || /duplicate key value/i.test(message);
  if (!isUnique) return false;
  return constraint ? message.includes(constraint) : true;
}

export function isCheckViolation(error: unknown, constraint?: string): boolean {
  const code = errorCode(error);
  const message = errorMessage(error);
  const isCheck = code === CHECK_VIOLATION || /violates check constraint/i.test(message);
  if (!isCheck) return false;
  return constraint ? message.includes(constraint) : true;
}

export function isForeignKeyViolation(error: unknown): boolean {
  const code = errorCode(error);
  return code === FOREIGN_KEY_VIOLATION || /violates foreign key constraint/i.test(errorMessage(error));
}
