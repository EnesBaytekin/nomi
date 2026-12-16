import { and, desc, eq, gt, isNull, lt, ne, or } from "drizzle-orm";
import { sessions, users } from "../db/schema.js";
import type { Conn } from "./users.js";

export type SessionRow = typeof sessions.$inferSelect;

export interface SessionWithUser {
  session: SessionRow;
  userDisabledAt: number | null;
}

const RETENTION_MS = 30 * 24 * 3600 * 1000;
export const MAX_ACTIVE_SESSIONS_PER_USER = 20;

export function insertSession(
  db: Conn,
  s: { id: string; userId: string; gen: number; expiresAt: number; now: number; userAgent: string | null },
): void {
  db.insert(sessions)
    .values({
      id: s.id,
      userId: s.userId,
      gen: s.gen,
      genConfirmedAt: null,
      expiresAt: s.expiresAt,
      revokedAt: null,
      createdAt: s.now,
      lastSeenAt: s.now,
      userAgent: s.userAgent,
    })
    .run();
}

export function getSessionWithUser(db: Conn, id: string): SessionWithUser | undefined {
  const row = db
    .select({ session: sessions, userDisabledAt: users.disabledAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id))
    .get();
  return row;
}

/** Moves to the next generation: unconfirmed, expiry pushed out. */
export function advanceGen(db: Conn, id: string, newGen: number, expiresAt: number, now: number): void {
  db.update(sessions)
    .set({ gen: newGen, genConfirmedAt: null, expiresAt, lastSeenAt: now })
    .where(eq(sessions.id, id))
    .run();
}

export function extendSession(db: Conn, id: string, expiresAt: number, now: number): void {
  db.update(sessions).set({ expiresAt, lastSeenAt: now }).where(eq(sessions.id, id)).run();
}

/** Marks the generation confirmed on first use of an access token carrying it. */
export function confirmGen(db: Conn, id: string, gen: number, now: number): void {
  db.update(sessions)
    .set({ genConfirmedAt: now, lastSeenAt: now })
    .where(and(eq(sessions.id, id), eq(sessions.gen, gen), isNull(sessions.genConfirmedAt)))
    .run();
}

export function touchSession(db: Conn, id: string, now: number): void {
  db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, id)).run();
}

/** Revokes one session of the given user. Returns false when it does not exist, is not theirs, or is already revoked. */
export function revokeSession(db: Conn, userId: string, id: string, now: number): boolean {
  const r = db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.id, id), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .run();
  return r.changes > 0;
}

/** Revokes by id alone (reuse detection, logout). */
export function revokeSessionById(db: Conn, id: string, now: number): void {
  db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.id, id), isNull(sessions.revokedAt))).run();
}

export function revokeAllForUser(db: Conn, userId: string, now: number, exceptId?: string): number {
  const cond = [eq(sessions.userId, userId), isNull(sessions.revokedAt)];
  if (exceptId) cond.push(ne(sessions.id, exceptId));
  return db.update(sessions).set({ revokedAt: now }).where(and(...cond)).run().changes;
}

export function listActiveSessions(db: Conn, userId: string, now: number): SessionRow[] {
  return db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .orderBy(desc(sessions.lastSeenAt), desc(sessions.createdAt))
    .all();
}

/** Housekeeping on login: drops long-dead rows and revokes the oldest sessions beyond the cap. */
export function pruneSessions(db: Conn, userId: string, now: number): void {
  db.delete(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        or(lt(sessions.revokedAt, now - RETENTION_MS), lt(sessions.expiresAt, now - RETENTION_MS)),
      ),
    )
    .run();
  const active = listActiveSessions(db, userId, now);
  for (const s of active.slice(MAX_ACTIVE_SESSIONS_PER_USER)) revokeSessionById(db, s.id, now);
}

