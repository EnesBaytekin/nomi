import { asc, eq, sql } from "drizzle-orm";
import type { User } from "@nomi/shared";
import type { Db } from "../db/connection.js";
import { sessions, users } from "../db/schema.js";
import { seedUser } from "../db/seed.js";

/** A Db or a transaction handle of it. */
export type Conn = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
export type UserRow = typeof users.$inferSelect;

export function toUser(row: UserRow): User {
  return { id: row.id, username: row.username, timezone: row.timezone, currency: "TRY", createdAt: row.createdAt };
}

/** Case-insensitive (the column is COLLATE NOCASE). */
export function findUserByUsername(db: Conn, username: string): UserRow | undefined {
  return db.select().from(users).where(eq(users.username, username)).get();
}

export function findUserById(db: Conn, id: string): UserRow | undefined {
  return db.select().from(users).where(eq(users.id, id)).get();
}

export class UsernameTakenError extends Error {
  constructor() {
    super("Username already exists");
    this.name = "UsernameTakenError";
  }
}

/** Creates the user and seeds the default categories/types in ONE transaction. */
export function createUserWithSeed(
  db: Db,
  input: { id: string; username: string; passwordHash: string; now: number },
): UserRow {
  return db.transaction((tx) => {
    if (findUserByUsername(tx, input.username)) throw new UsernameTakenError();
    tx.insert(users)
      .values({ id: input.id, username: input.username, passwordHash: input.passwordHash, createdAt: input.now })
      .run();
    seedUser(tx as unknown as Db, input.id); // nested transaction = savepoint
    return findUserById(tx, input.id)!;
  });
}

export function setPasswordHash(db: Conn, userId: string, passwordHash: string): void {
  db.update(users).set({ passwordHash }).where(eq(users.id, userId)).run();
}

export function setTimezone(db: Conn, userId: string, timezone: string): void {
  db.update(users).set({ timezone }).where(eq(users.id, userId)).run();
}

export function setDisabledAt(db: Conn, userId: string, disabledAt: number | null): void {
  db.update(users).set({ disabledAt }).where(eq(users.id, userId)).run();
}

export interface UserListItem {
  id: string;
  username: string;
  createdAt: number;
  disabledAt: number | null;
  activeSessions: number;
}

export function listUsers(db: Conn, now: number): UserListItem[] {
  return db
    .select({
      id: users.id,
      username: users.username,
      createdAt: users.createdAt,
      disabledAt: users.disabledAt,
      activeSessions: sql<number>`(SELECT count(*) FROM ${sessions} WHERE ${sessions.userId} = ${users.id} AND ${sessions.revokedAt} IS NULL AND ${sessions.expiresAt} > ${now})`,
    })
    .from(users)
    .orderBy(asc(users.createdAt), asc(users.username))
    .all();
}
