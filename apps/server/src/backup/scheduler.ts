import type { Clock } from "../clock.js";
import type { SqliteHandle } from "../db/connection.js";
import { createSnapshot, listSnapshots, pruneSnapshots } from "./snapshot.js";

export interface BackupLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface BackupScheduler {
  /** Runs a backup if the newest snapshot is older than the interval. Never throws. */
  runIfDue(): Promise<void>;
  stop(): void;
}

/** A snapshot is due when the newest one is older than this (a bit under 24 h so the daily slot never slips a day). */
const DUE_AFTER_MS = 23 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const FIRST_CHECK_MS = 60 * 1000;

/**
 * Daily encrypted snapshots from inside the process. Checks an hour at a time and after startup, so a machine that
 * was off at the usual time still gets its snapshot. A failure is logged and retried at the next check; it never
 * propagates.
 */
export function startBackupScheduler(options: {
  sqlite: SqliteHandle;
  key: string;
  dir: string;
  clock: Clock;
  log: BackupLogger;
}): BackupScheduler {
  const { sqlite, key, dir, clock, log } = options;
  let running = false;
  let stopped = false;

  const runIfDue = async (): Promise<void> => {
    if (running || stopped) return;
    running = true;
    try {
      const now = clock.now();
      const latest = listSnapshots(dir)[0];
      if (latest && now - latest.time < DUE_AFTER_MS) return;
      const snap = createSnapshot({ sqlite, key, dir, now });
      const removed = pruneSnapshots(dir);
      log.info({ file: snap.name, bytes: snap.bytes, pruned: removed.length }, "backup created");
    } catch (err) {
      log.error({ err }, "backup failed");
    } finally {
      running = false;
    }
  };

  const first = setTimeout(() => void runIfDue(), FIRST_CHECK_MS);
  const every = setInterval(() => void runIfDue(), CHECK_EVERY_MS);
  first.unref();
  every.unref();
  return {
    runIfDue,
    stop() {
      stopped = true;
      clearTimeout(first);
      clearInterval(every);
    },
  };
}
