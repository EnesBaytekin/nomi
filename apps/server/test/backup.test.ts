import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import { createFixedClock } from "../src/clock.js";
import { ConfigError } from "../src/config.js";
import { openDatabase } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { users } from "../src/db/schema.js";
import {
  createSnapshot,
  KEEP_DAILY,
  KEEP_MONTHLY,
  listSnapshots,
  openWithKey,
  parseSnapshotName,
  pruneSnapshots,
  resolveBackupConfig,
  restoreSnapshot,
  snapshotName,
  startBackupScheduler,
} from "../src/backup/index.js";
import { createTestDb, insertUser, randomKey, tempDir } from "./helpers.js";

const DAY = 24 * 3600 * 1000;
const T0 = Date.UTC(2026, 5, 15, 3, 0, 0);

describe("snapshot", () => {
  it("is unreadable without the key and opens with it", () => {
    const h = createTestDb();
    insertUser(h, "u1", "marker-username-xyz");
    const dir = path.join(tempDir(), "backups");
    const snap = createSnapshot({ sqlite: h.sqlite, key: h.key, dir, now: T0 });

    expect(snap.name).toBe("nomi-20260615-030000.db");
    expect(readdirSync(dir)).toEqual([snap.name]); // no temp leftovers
    const bytes = readFileSync(snap.path);
    expect(bytes.subarray(0, 15).toString("latin1")).not.toBe("SQLite format 3");
    expect(bytes.includes("marker-username-xyz")).toBe(false);

    const plain = new Database(snap.path, { readonly: true });
    expect(() => plain.prepare("SELECT count(*) FROM sqlite_master").get()).toThrow();
    plain.close();
    expect(() => openWithKey(snap.path, randomKey())).toThrow();

    const ok = openWithKey(snap.path, h.key);
    expect(ok.prepare("SELECT username FROM users").get()).toEqual({ username: "marker-username-xyz" });
    ok.close();
  });

  it("does not leave a file behind when it fails, and refuses to overwrite", () => {
    const h = createTestDb();
    const dir = tempDir();
    createSnapshot({ sqlite: h.sqlite, key: h.key, dir, now: T0 });
    expect(() => createSnapshot({ sqlite: h.sqlite, key: h.key, dir, now: T0 })).toThrow(/already exists/);
    // Wrong key makes post-write verification fail: nothing is published.
    expect(() => createSnapshot({ sqlite: h.sqlite, key: randomKey(), dir, now: T0 + 1000 })).toThrow();
    expect(readdirSync(dir)).toEqual(["nomi-20260615-030000.db"]);
  });

  it("round-trips names", () => {
    expect(parseSnapshotName(snapshotName(T0))).toBe(T0);
    expect(parseSnapshotName("notes.db")).toBeNull();
  });
});

describe("rotation", () => {
  function seedFiles(times: number[]): string {
    const dir = tempDir();
    for (const t of times) writeFileSync(path.join(dir, snapshotName(t)), "x");
    return dir;
  }

  it("keeps 14 daily and 6 monthly, newest per bucket", () => {
    // One snapshot per day for 200 days, plus a second one on the last day.
    const times = Array.from({ length: 200 }, (_, i) => T0 - i * DAY);
    times.push(T0 + 3600 * 1000);
    const dir = seedFiles(times);
    writeFileSync(path.join(dir, "keep-me.txt"), "not a snapshot");
    writeFileSync(path.join(dir, ".tmp-stale"), "partial");

    const removed = pruneSnapshots(dir);
    const kept = listSnapshots(dir);
    const days = new Set(kept.map((s) => new Date(s.time).toISOString().slice(0, 10)));

    // Latest 14 days all present (the newest day only with its newest file).
    for (let i = 0; i < KEEP_DAILY; i++) {
      expect(days.has(new Date(T0 - i * DAY).toISOString().slice(0, 10))).toBe(true);
    }
    expect(kept.some((s) => s.time === T0)).toBe(false); // older file of the same day is dropped
    expect(kept[0]?.time).toBe(T0 + 3600 * 1000);
    // Older than 14 days: only the newest of each month, 6 months in total (current month included).
    const older = kept.filter((s) => s.time < T0 - (KEEP_DAILY - 1) * DAY);
    const months = older.map((s) => new Date(s.time).toISOString().slice(0, 7));
    expect(new Set(months).size).toBe(months.length);
    expect(months.length).toBeGreaterThan(0);
    expect(months.length).toBeLessThanOrEqual(KEEP_MONTHLY);
    expect(kept.length).toBeLessThanOrEqual(KEEP_DAILY + KEEP_MONTHLY);
    expect(removed.length + kept.length).toBe(201);
    expect(existsSync(path.join(dir, "keep-me.txt"))).toBe(true);
    expect(existsSync(path.join(dir, ".tmp-stale"))).toBe(false);
  });

  it("keeps everything when there are few snapshots", () => {
    const dir = seedFiles([T0, T0 - DAY, T0 - 40 * DAY]);
    expect(pruneSnapshots(dir)).toEqual([]);
  });
});

describe("scheduler", () => {
  it("backs up when due, skips when recent, and survives failures", async () => {
    const h = createTestDb();
    const dir = path.join(tempDir(), "b");
    const clock = createFixedClock(T0);
    const log = { info: vi.fn(), error: vi.fn() };
    const s = startBackupScheduler({ sqlite: h.sqlite, key: h.key, dir, clock, log });

    await s.runIfDue();
    expect(listSnapshots(dir)).toHaveLength(1);
    clock.advance(3600 * 1000);
    await s.runIfDue();
    expect(listSnapshots(dir)).toHaveLength(1);
    clock.advance(24 * 3600 * 1000);
    await s.runIfDue();
    expect(listSnapshots(dir)).toHaveLength(2);
    expect(log.error).not.toHaveBeenCalled();

    // Backup directory unusable (a file where the dir should be): logged, no throw.
    const blocker = path.join(tempDir(), "file");
    writeFileSync(blocker, "x");
    const bad = startBackupScheduler({ sqlite: h.sqlite, key: h.key, dir: path.join(blocker, "sub"), clock, log });
    await expect(bad.runIfDue()).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(1);
    s.stop();
    bad.stop();
  });
});

describe("config", () => {
  it("rejects a backup dir beside the secrets or data", () => {
    const paths = { dataDir: "/srv/data", secretsDir: "/srv/secrets" };
    expect(() => resolveBackupConfig({ BACKUP_DIR: "/srv/secrets/backups" }, paths)).toThrow(ConfigError);
    expect(() => resolveBackupConfig({ BACKUP_DIR: "/srv/data" }, paths)).toThrow(ConfigError);
    expect(() => resolveBackupConfig({ BACKUP_ENABLED: "maybe", BACKUP_DIR: "/srv/b" }, paths)).toThrow(ConfigError);
    expect(resolveBackupConfig({ BACKUP_DIR: "/srv/backups" }, paths)).toEqual({ dir: "/srv/backups", enabled: true });
    expect(resolveBackupConfig({ BACKUP_DIR: "/srv/b", BACKUP_ENABLED: "false" }, paths).enabled).toBe(false);
  });
});

describe("restore", () => {
  it("restores a snapshot over a changed database and keeps the replaced one", () => {
    const root = tempDir();
    const dbPath = path.join(root, "data", "nomi.db");
    const backupDir = path.join(root, "backups");
    mkdirSync(path.dirname(dbPath));
    const key = randomKey();

    const live = openDatabase({ path: dbPath, key });
    runMigrations(live.db);
    live.db.insert(users).values({ id: "u1", username: "alice", passwordHash: "x", createdAt: 0 }).run();
    const snap = createSnapshot({ sqlite: live.sqlite, key, dir: backupDir, now: T0 });
    live.db.insert(users).values({ id: "u2", username: "bob", passwordHash: "x", createdAt: 0 }).run();
    live.close();

    const result = restoreSnapshot({ snapshotPath: snap.path, dbPath, backupDir, key, now: T0 + 1000 });
    expect(result.safetyCopy).toMatch(/pre-restore-20260615-030001\.db$/);

    const restored = openDatabase({ path: dbPath, key });
    expect(restored.sqlite.prepare("SELECT username FROM users ORDER BY id").all()).toEqual([{ username: "alice" }]);
    restored.close();
    const before = openWithKey(result.safetyCopy!, key);
    expect(before.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 2 });
    before.close();
    // The safety copy is not a rotated snapshot name.
    expect(listSnapshots(backupDir).map((s) => s.name)).toEqual([snap.name]);
    expect(existsSync(`${dbPath}.restore-tmp`)).toBe(false);
  });

  it("restores into an empty data dir (disaster recovery) and refuses a snapshot of another key", () => {
    const src = createTestDb();
    insertUser(src, "u1", "carol");
    const backupDir = path.join(tempDir(), "b");
    const snap = createSnapshot({ sqlite: src.sqlite, key: src.key, dir: backupDir, now: T0 });

    const dbPath = path.join(tempDir(), "data", "nomi.db");
    expect(() => restoreSnapshot({ snapshotPath: snap.path, dbPath, backupDir, key: randomKey(), now: T0 })).toThrow(/cannot be opened/);
    expect(existsSync(dbPath)).toBe(false);

    const result = restoreSnapshot({ snapshotPath: snap.path, dbPath, backupDir, key: src.key, now: T0 });
    expect(result).toEqual({ safetyCopy: null, movedAside: null });
    const h = openDatabase({ path: dbPath, key: src.key });
    expect(h.sqlite.prepare("SELECT username FROM users").get()).toEqual({ username: "carol" });
    h.close();
  });
});
