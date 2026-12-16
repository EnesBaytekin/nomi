import { buildApp } from "./app.js";
import { createAuthenticator } from "./auth/authenticator.js";
import { systemClock } from "./clock.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/connection.js";
import { runMigrations } from "./db/migrate.js";

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.generatedSecrets.length) console.log(`Generated secret files in ${config.secretsDir}: ${config.generatedSecrets.join(", ")}`);
  const handle = openDatabase({ path: config.dbPath, key: config.dbKey });
  runMigrations(handle.db);

  const app = await buildApp({
    config,
    db: handle.db,
    authenticate: createAuthenticator({ config, db: handle.db, clock: systemClock }),
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down");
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
