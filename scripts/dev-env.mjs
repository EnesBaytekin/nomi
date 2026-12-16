import path from "node:path";

/** Environment shared by `npm run dev` and `npm run cli`, so both use the same local database. */
export function devEnv(root, secretsDir) {
  return {
    ...process.env,
    NODE_ENV: "development",
    DATA_DIR: path.join(root, "data"),
    SECRETS_DIR: secretsDir,
    BACKUP_DIR: path.join(root, "backups"),
    PUBLIC_ORIGIN: "http://localhost:5173",
  };
}
