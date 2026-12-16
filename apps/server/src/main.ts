import { buildApp } from "./app.js";
import { resolveBackupConfig, startBackupScheduler } from "./backup/index.js";
import { systemClock } from "./clock.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/connection.js";
import { runMigrations } from "./db/migrate.js";

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.generatedSecrets.length) console.log(`Generated secret files in ${config.secretsDir}: ${config.generatedSecrets.join(", ")}`);
  const handle = openDatabase({ path: config.dbPath, key: config.dbKey });
  runMigrations(handle.db);

  // TODO(auth WP): pass the real `authenticate`. Until then every protected route answers 401.
  const app = await buildApp({ config, db: handle.db });

  const backup = resolveBackupConfig(process.env, config);
  const scheduler = backup.enabled
    ? startBackupScheduler({ sqlite: handle.sqlite, key: config.dbKey, dir: backup.dir, clock: systemClock, log: app.log })
    : null;

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down");
    scheduler?.stop();
    await app.close();
    handle.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  // Config errors never contain secret values.
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
