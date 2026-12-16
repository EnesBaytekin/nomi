import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, chmodSync, statSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { SqliteHandle } from "../db/connection.js";

/** Rotation policy: newest snapshot of each of the last 14 days plus newest of each of the last 6 months. */
export const KEEP_DAILY = 14;
export const KEEP_MONTHLY = 6;

const SNAPSHOT_RE = /^nomi-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.db$/;
const TEMP_PREFIX = ".tmp-";

export interface SnapshotInfo {
  name: string;
  path: string;
  /** UTC milliseconds encoded in the file name. */
  time: number;
}

export interface SnapshotResult extends SnapshotInfo {
  bytes: number;
}

/** `nomi-YYYYMMDD-HHMMSS.db`, UTC. */
export function snapshotName(time: number): string {
  const d = new Date(time);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `nomi-${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}.db`;
}

export function parseSnapshotName(name: string): number | null {
  const m = SNAPSHOT_RE.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

const PRE_MIGRATE_RE = /^pre-migrate-.+-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.db$/;

/** `pre-migrate-<tag>-YYYYMMDD-HHMMSS.db`, UTC. `tag` is the newest migration's journal tag. */
export function preMigrateName(tag: string, time: number): string {
  return `pre-migrate-${tag}-${snapshotName(time).slice("nomi-".length)}`;
}

/** `pre-migrate-*` snapshots in `dir`, newest first (name order breaks ties). A missing directory is an empty list. */
export function listPreMigrateSnapshots(dir: string): SnapshotInfo[] {
  if (!existsSync(dir)) return [];
  const out: SnapshotInfo[] = [];
  for (const name of readdirSync(dir)) {
    const m = PRE_MIGRATE_RE.exec(name);
    if (!m) continue;
    const [y, mo, d, h, mi, sec] = m.slice(1).map(Number) as [number, number, number, number, number, number];
    out.push({ name, path: path.join(dir, name), time: Date.UTC(y, mo - 1, d, h, mi, sec) });
  }
  return out.sort((a, b) => b.time - a.time || (a.name < b.name ? 1 : -1));
}

/** Deletes all but the newest `keep` of `snapshots` (as returned by a list function, newest first). */
export function pruneNamedSnapshots(snapshots: SnapshotInfo[], keep: number): string[] {
  const removed: string[] = [];
  for (const s of snapshots.slice(keep)) {
    rmSync(s.path, { force: true });
    removed.push(s.name);
  }
  return removed;
}

/** Snapshots in `dir`, newest first. A missing directory is an empty list. */
export function listSnapshots(dir: string): SnapshotInfo[] {
  if (!existsSync(dir)) return [];
  const out: SnapshotInfo[] = [];
  for (const name of readdirSync(dir)) {
    const time = parseSnapshotName(name);
    if (time !== null) out.push({ name, path: path.join(dir, name), time });
  }
  return out.sort((a, b) => b.time - a.time);
}

/** Opens a database file with the given raw hex key and returns the handle; throws if the key is wrong. */
export function openWithKey(file: string, key: string, readonly = true): SqliteHandle {
  const db = new Database(file, { readonly, fileMustExist: true });
  try {
    db.pragma("cipher = 'sqlcipher'");
    db.pragma(`key = "x'${key}'"`);
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

/** Throws unless `file` opens with `key` and passes SQLite's integrity check. */
export function verifySnapshot(file: string, key: string): void {
  let db: SqliteHandle;
  try {
    db = openWithKey(file, key);
  } catch {
    throw new Error(`${file} cannot be opened with the current database key (wrong key or not a nomi database)`);
  }
  try {
    const result = db.pragma("integrity_check", { simple: true });
    if (result !== "ok") throw new Error(`${file} failed the integrity check: ${String(result)}`);
  } finally {
    db.close();
  }
}

function fsyncPath(p: string): void {
  const fd = openSync(p, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Writes an encrypted snapshot of the live database into `dir`.
 *
 * `VACUUM INTO` on the already-keyed connection produces a file encrypted with the same key (verified by tests),
 * consistent even while the app writes. The snapshot is written under a temp name, verified with the key, fsynced
 * and renamed, so `dir` never contains a partial snapshot under a real name.
 */
export function createSnapshot(options: { sqlite: SqliteHandle; key: string; dir: string; now: number; prefixName?: string }): SnapshotResult {
  const { sqlite, key, dir, now } = options;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = options.prefixName ?? snapshotName(now);
  const finalPath = path.join(dir, name);
  if (existsSync(finalPath)) throw new Error(`Snapshot ${name} already exists`);
  const tmpPath = path.join(dir, `${TEMP_PREFIX}${name}.${process.pid}`);
  rmSync(tmpPath, { force: true });
  try {
    sqlite.prepare("VACUUM INTO ?").run(tmpPath);
    verifySnapshot(tmpPath, key);
    chmodSync(tmpPath, 0o600);
    fsyncPath(tmpPath);
    renameSync(tmpPath, finalPath);
    fsyncPath(dir);
  } catch (err) {
    rmSync(tmpPath, { force: true });
    throw err;
  }
  return { name, path: finalPath, time: now, bytes: statSync(finalPath).size };
}

/**
 * Names to keep: the newest snapshot of each of the last `KEEP_DAILY` UTC days that have snapshots, plus the newest
 * snapshot of each of the last `KEEP_MONTHLY` UTC months. Pure, so rotation is easy to test.
 */
export function selectKept(snapshots: SnapshotInfo[]): Set<string> {
  const sorted = [...snapshots].sort((a, b) => b.time - a.time);
  const keep = new Set<string>();
  const days = new Set<string>();
  const months = new Set<string>();
  for (const s of sorted) {
    const iso = new Date(s.time).toISOString();
    const day = iso.slice(0, 10);
    const month = iso.slice(0, 7);
    if (!days.has(day) && days.size < KEEP_DAILY) {
      days.add(day);
      keep.add(s.name);
    }
    if (!months.has(month) && months.size < KEEP_MONTHLY) {
      months.add(month);
      keep.add(s.name);
    }
  }
  return keep;
}

/** Deletes snapshots outside the retention policy and leftover temp files. Only touches files named like snapshots. */
export function pruneSnapshots(dir: string): string[] {
  if (!existsSync(dir)) return [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith(TEMP_PREFIX)) rmSync(path.join(dir, name), { force: true });
  }
  const all = listSnapshots(dir);
  const keep = selectKept(all);
  const removed: string[] = [];
  for (const s of all) {
    if (!keep.has(s.name)) {
      rmSync(s.path, { force: true });
      removed.push(s.name);
    }
  }
  return removed;
}
