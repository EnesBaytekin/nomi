import { copyFileSync, existsSync, fsyncSync, closeSync, openSync, renameSync, rmSync, mkdirSync } from "node:fs";
import path from "node:path";
import { openDatabase } from "../db/connection.js";
import { createSnapshot, verifySnapshot } from "./snapshot.js";

export interface RestoreResult {
  /** Snapshot of the replaced database (in the backup dir), or null if there was nothing to replace. */
  safetyCopy: string | null;
  /** Where the replaced files were moved when they could not be snapshotted with the current key. */
  movedAside: string | null;
}

/**
 * Replaces `<dataDir>/nomi.db` with a snapshot. The application MUST be stopped.
 *
 * The snapshot must open with `key` (verified first; nothing is touched otherwise). The database being replaced is
 * kept: as a verified `pre-restore-*.db` snapshot in the backup dir when it opens with `key`, otherwise its files
 * are renamed aside. The new file is copied next to the target and renamed into place.
 */
export function restoreSnapshot(options: {
  snapshotPath: string;
  dbPath: string;
  backupDir: string;
  key: string;
  now: number;
}): RestoreResult {
  const { snapshotPath, dbPath, backupDir, key, now } = options;
  if (!existsSync(snapshotPath)) throw new Error(`Snapshot not found: ${snapshotPath}`);
  verifySnapshot(snapshotPath, key);

  const dir = path.dirname(dbPath);
  mkdirSync(dir, { recursive: true });
  const tmp = `${dbPath}.restore-tmp`;
  rmSync(tmp, { force: true });
  copyFileSync(snapshotPath, tmp);
  const fd = openSync(tmp, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }

  const result: RestoreResult = { safetyCopy: null, movedAside: null };
  if (existsSync(dbPath)) {
    try {
      const handle = openDatabase({ path: dbPath, key });
      try {
        const stamp = new Date(now).toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
        const copy = createSnapshot({ sqlite: handle.sqlite, key, dir: backupDir, now, prefixName: `pre-restore-${stamp}.db` });
        result.safetyCopy = copy.path;
      } finally {
        handle.close();
      }
    } catch {
      const suffix = `.before-restore-${now}`;
      for (const ext of ["", "-wal", "-shm"]) {
        if (existsSync(dbPath + ext)) renameSync(dbPath + ext, dbPath + ext + suffix);
      }
      result.movedAside = dbPath + suffix;
    }
  }
  // A stale WAL/SHM from the replaced database must never be applied to the restored file.
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
  renameSync(tmp, dbPath);
  return result;
}
