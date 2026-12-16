import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { schema } from "./schema.js";

export type SqliteHandle = InstanceType<typeof Database>;
export type Db = BetterSQLite3Database<typeof schema> & { $client: SqliteHandle };

export interface DbHandle {
  /** Drizzle instance; repositories take this. */
  db: Db;
  /** Raw driver handle (pragmas, backups, close). */
  sqlite: SqliteHandle;
  close(): void;
}

export class DatabaseKeyError extends Error {
  constructor(message = "Cannot open database: missing or wrong encryption key") {
    super(message);
    this.name = "DatabaseKeyError";
  }
}

export interface OpenDatabaseOptions {
  /** File path, or ":memory:" (encrypted in-memory DBs are not meaningful; used only in rare tests). */
  path: string;
  /** 64 hex characters (256-bit raw key). */
  key: string;
}

/**
 * Opens (or creates) the encrypted database. The key is applied before any other statement, then verified
 * by reading the schema table, so a wrong key fails here with DatabaseKeyError instead of later.
 * Cipher: SQLCipher-compatible AES-256 via better-sqlite3-multiple-ciphers.
 */
export function openDatabase({ path, key }: OpenDatabaseOptions): DbHandle {
  if (!/^[0-9a-fA-F]{64}$/.test(key)) throw new DatabaseKeyError("Database key must be 64 hex characters");
  const sqlite = new Database(path);
  try {
    sqlite.pragma("cipher = 'sqlcipher'");
    sqlite.pragma(`key = "x'${key}'"`);
    try {
      sqlite.prepare("SELECT count(*) FROM sqlite_master").get();
    } catch (err) {
      void err;
      throw new DatabaseKeyError();
    }
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");
    sqlite.pragma("synchronous = NORMAL");
  } catch (err) {
    sqlite.close();
    throw err;
  }
  return { db: drizzle(sqlite, { schema }), sqlite, close: () => sqlite.close() };
}
