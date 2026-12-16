import { existsSync } from "node:fs";
import path from "node:path";
import { resolveBackupConfig } from "./backup/config.js";
import { restoreSnapshot } from "./backup/restore.js";
import { createSnapshot, listPreMigrateSnapshots, listSnapshots, pruneSnapshots } from "./backup/snapshot.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/connection.js";

const USAGE = `Usage:
  nomi backup                 take an encrypted snapshot now (safe while the app is running)
  nomi backup list            list snapshots (including pre-migrate-* ones taken before a schema upgrade)
  nomi restore <file> --yes   replace the database with a snapshot (STOP the app first)
                              <file> is a path, or a file name inside the backup directory.
                              Rolling back an upgrade = restore the matching pre-migrate-* snapshot (and run the previous version)`;

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  if (command !== "backup" && command !== "restore") {
    console.error(USAGE);
    return 2;
  }
  const config = loadConfig();
  const backup = resolveBackupConfig(process.env, config);
  const now = Date.now();

  if (command === "backup" && rest[0] === "list") {
    const snaps = [...listSnapshots(backup.dir), ...listPreMigrateSnapshots(backup.dir)].sort((a, b) => b.time - a.time);
    if (!snaps.length) console.log(`No snapshots in ${backup.dir}`);
    for (const s of snaps) console.log(`${s.name}  ${new Date(s.time).toISOString()}`);
    return 0;
  }

  if (command === "backup") {
    if (rest.length) {
      console.error(USAGE);
      return 2;
    }
    if (!existsSync(config.dbPath)) throw new Error(`No database at ${config.dbPath}; nothing to back up`);
    const handle = openDatabase({ path: config.dbPath, key: config.dbKey });
    try {
      const snap = createSnapshot({ sqlite: handle.sqlite, key: config.dbKey, dir: backup.dir, now });
      const removed = pruneSnapshots(backup.dir);
      console.log(`Backup written: ${snap.path} (${snap.bytes} bytes)${removed.length ? `, pruned ${removed.length} old` : ""}`);
    } finally {
      handle.close();
    }
    return 0;
  }

  const target = rest.find((a) => !a.startsWith("--"));
  if (!target || !rest.includes("--yes") || rest.some((a) => a.startsWith("--") && a !== "--yes")) {
    console.error(USAGE);
    return 2;
  }
  const snapshotPath = path.isAbsolute(target) || target.includes("/") ? path.resolve(target) : path.join(backup.dir, target);
  const result = restoreSnapshot({ snapshotPath, dbPath: config.dbPath, backupDir: backup.dir, key: config.dbKey, now });
  console.log(`Restored ${snapshotPath} to ${config.dbPath}`);
  if (result.safetyCopy) console.log(`The previous database was saved as ${result.safetyCopy}`);
  if (result.movedAside) console.log(`The previous database files were moved to ${result.movedAside}*`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
