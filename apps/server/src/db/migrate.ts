import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { createSnapshot, listPreMigrateSnapshots, pruneNamedSnapshots, preMigrateName } from "../backup/snapshot.js";
import type { Db } from "./connection.js";

/** `apps/server/drizzle`, resolved relative to both `src/db` and `dist/db`. */
export const MIGRATIONS_FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../drizzle");

/** How many `pre-migrate-*` snapshots are kept. */
export const KEEP_PRE_MIGRATE = 3;

export interface MigrateOptions {
  migrationsFolder?: string;
  /**
   * Where and how to take the pre-migration snapshot. Required whenever an existing database has pending
   * migrations (the snapshot is taken even when scheduled backups are disabled); a fresh database never needs it.
   */
  snapshot?: { key: string; dir: string; now: () => number };
}

export interface MigrateResult {
  applied: boolean;
  /** Path of the pre-migrate snapshot, when one was taken. */
  snapshotPath: string | null;
}

interface JournalEntry {
  when: number;
  tag: string;
}

function readJournal(folder: string): JournalEntry[] {
  const file = path.join(folder, "meta", "_journal.json");
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, "utf8")) as { entries: JournalEntry[] }).entries;
}

/**
 * Applies pending SQL migrations. Safe to call on every start; already-applied migrations are skipped.
 *
 * - Fresh database (no `__drizzle_migrations` rows): migrates directly, no snapshot.
 * - Existing database with pending migrations: first writes an encrypted `pre-migrate-<tag>-<stamp>.db` snapshot
 *   (rollback = restore it). If that fails, nothing is touched and the error propagates.
 * - Foreign keys are switched OFF outside any transaction (a PRAGMA inside the migration SQL is a no-op because
 *   drizzle wraps all files in one transaction), verified, and always switched back ON and verified afterwards.
 */
export function runMigrations(db: Db, options: MigrateOptions | string = {}): MigrateResult {
  const opts: MigrateOptions = typeof options === "string" ? { migrationsFolder: options } : options;
  const folder = opts.migrationsFolder ?? MIGRATIONS_FOLDER;
  const sqlite = db.$client;

  const journal = readJournal(folder);
  const newest = journal.reduce<JournalEntry | null>((a, e) => (a === null || e.when > a.when ? e : a), null);
  const hasTable = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get() !== undefined;
  const last = hasTable
    ? (sqlite.prepare("SELECT MAX(created_at) AS t FROM __drizzle_migrations").get() as { t: number | null }).t
    : null;
  const fresh = last === null;
  const pending = newest !== null && (fresh || last < newest.when);

  let snapshotPath: string | null = null;
  if (pending && !fresh) {
    if (!opts.snapshot) throw new Error("Pending migrations on an existing database need a pre-migrate snapshot target");
    const { key, dir, now } = opts.snapshot;
    const time = now();
    snapshotPath = createSnapshot({ sqlite, key, dir, now: time, prefixName: preMigrateName(newest.tag, time) }).path;
    pruneNamedSnapshots(listPreMigrateSnapshots(dir), KEEP_PRE_MIGRATE);
  }

  const setForeignKeys = (on: boolean) => {
    sqlite.pragma(`foreign_keys = ${on ? "ON" : "OFF"}`);
    if (Number(sqlite.pragma("foreign_keys", { simple: true })) !== (on ? 1 : 0)) {
      throw new Error(`Could not switch foreign_keys ${on ? "on" : "off"}`);
    }
  };
  setForeignKeys(false);
  try {
    migrate(db, { migrationsFolder: folder });
  } finally {
    setForeignKeys(true);
  }
  return { applied: pending, snapshotPath };
}
