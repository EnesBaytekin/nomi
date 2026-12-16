#!/usr/bin/env node
import { resolveBackupConfig } from "./backup/index.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/connection.js";
import { runMigrations } from "./db/migrate.js";
import { systemClock } from "./clock.js";
import { CliError, USAGE, runCli } from "./cli/commands.js";
import { readNewPassword } from "./cli/prompt.js";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const config = loadConfig();
  const handle = openDatabase({ path: config.dbPath, key: config.dbKey });
  try {
    // Idempotent; safe while the server is running (WAL + busy_timeout). Snapshots first when an upgrade is pending.
    const backup = resolveBackupConfig(process.env, config);
    runMigrations(handle.db, { snapshot: { key: config.dbKey, dir: backup.dir, now: () => Date.now() } });
    await runCli(argv, {
      db: handle.db,
      clock: systemClock,
      readPassword: () => readNewPassword(),
      out: (line) => console.log(line),
    });
  } finally {
    handle.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof CliError || err instanceof Error ? err.message : err);
  process.exit(1);
});
