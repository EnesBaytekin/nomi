import path from "node:path";
import { ConfigError } from "../config.js";

export interface BackupConfig {
  /** Directory receiving snapshots (its own mount; never inside the secrets or data dirs). */
  dir: string;
  /** Daily in-process snapshots. `BACKUP_ENABLED=false` turns them off (the CLI still works). */
  enabled: boolean;
}

const inside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** Reads BACKUP_DIR (default `backups`) and BACKUP_ENABLED (default true). Relative paths resolve against `cwd`. */
export function resolveBackupConfig(
  env: Record<string, string | undefined>,
  paths: { dataDir: string; secretsDir: string },
  cwd: string = process.cwd(),
): BackupConfig {
  const dir = path.resolve(cwd, env.BACKUP_DIR?.trim() || "backups");
  const flag = env.BACKUP_ENABLED?.trim().toLowerCase();
  if (flag !== undefined && !["", "true", "false", "1", "0"].includes(flag)) {
    throw new ConfigError("Invalid configuration: BACKUP_ENABLED must be true or false");
  }
  for (const [label, other] of [["SECRETS_DIR", paths.secretsDir], ["DATA_DIR", paths.dataDir]] as const) {
    if (inside(dir, other) || inside(other, dir)) {
      throw new ConfigError(`Invalid configuration: BACKUP_DIR (${dir}) must be separate from ${label} (${other}); the key must never sit beside backups`);
    }
  }
  return { dir, enabled: flag !== "false" && flag !== "0" };
}
