import { createHash, randomBytes } from "node:crypto";

import { and, eq, isNull, lt, or } from "drizzle-orm";

import type { DbHandle } from "@/lib/db/client";
import { sessions, users } from "@/lib/db/schema";

export const SESSION_COOKIE = "hostelops_session";
export const ORG_COOKIE = "hostelops_org";
export const PROPERTY_COOKIE = "hostelops_property";

/** Sessions last two weeks; a sign-in refreshes the window. */
export const SESSION_TTL_DAYS = 14;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface IssuedSession {
  sessionId: string;
  token: string;
  expiresAt: Date;
}

/**
 * Issues a session. The cookie carries a random token and the database stores
 * only its hash, so a leaked database row cannot be replayed as a login, and
 * revoking a row immediately ends that device's access (FR-14).
 */
export async function createSession(
  db: DbHandle,
  userId: string,
  userAgent?: string | null,
): Promise<IssuedSession> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000);

  const [row] = await db
    .insert(sessions)
    .values({
      userId,
      tokenHash: hashToken(token),
      userAgent: userAgent?.slice(0, 250) ?? null,
      expiresAt,
      lastSeenAt: new Date(),
    })
    .returning({ id: sessions.id });

  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId));

  return { sessionId: row.id, token, expiresAt };
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  expiresAt: Date;
}

/** Returns the live session for a cookie token, or null if it is not usable. */
export async function resolveSession(
  db: DbHandle,
  token: string | undefined,
): Promise<ResolvedSession | null> {
  if (!token) return null;

  const [row] = await db
    .select({
      id: sessions.id,
      userId: sessions.userId,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
    })
    .from(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);

  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt.getTime() <= Date.now()) return null;

  return { sessionId: row.id, userId: row.userId, expiresAt: row.expiresAt };
}

export async function touchSession(db: DbHandle, sessionId: string): Promise<void> {
  await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, sessionId));
}

export async function revokeSession(db: DbHandle, sessionId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

/** Used when staff access is revoked or a password changes. */
export async function revokeAllSessionsForUser(db: DbHandle, userId: string): Promise<number> {
  const rows = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return rows.length;
}

/** Housekeeping: drops rows that can no longer authenticate anyone. */
export async function deleteExpiredSessions(db: DbHandle): Promise<number> {
  const cutoff = new Date(Date.now() - 86_400_000);
  const rows = await db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, new Date()), lt(sessions.revokedAt, cutoff)))
    .returning({ id: sessions.id });
  return rows.length;
}
