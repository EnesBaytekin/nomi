import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export interface AppConfig {
  env: "development" | "production" | "test";
  /** Bind address. */
  host: string;
  /** Listen port (inside the container this is the port the app binds). */
  port: number;
  /** Directory holding the encrypted database (a separate mount from secrets). */
  dataDir: string;
  /** Directory holding secret files (a separate mount from data). */
  secretsDir: string;
  /** Absolute path of the encrypted SQLite file: `<dataDir>/nomi.db`. */
  dbPath: string;
  /** 64 hex chars = 256-bit database key. Never log. */
  dbKey: string;
  /** HS256 signing secret for access tokens. Never log. */
  jwtSecret: string;
  /** HMAC key for refresh tokens. Never log. */
  refreshKey: string;
  /**
   * Optional extra browser origin (scheme://host[:port]) accepted on /api/auth/* besides the same-origin rule,
   * for proxies that rewrite the Host header. null = same-origin only.
   */
  publicOrigin: string | null;
  /**
   * Number of trusted proxy hops in front of the app (0 = none: the socket address is the client IP).
   * With N > 0 the client IP is the Nth entry from the RIGHT of X-Forwarded-For (counting the socket peer as
   * hop 0), i.e. only addresses appended by our own proxies are believed; leading, client-supplied entries are ignored.
   * Production (cloudflared -> app) uses 1.
   */
  trustedProxyHops: number;
  /** Directory of the built web app to serve, if any. */
  staticDir: string | null;
  logLevel: "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export const DB_FILE_NAME = "nomi.db";
export const SECRET_FILE_NAMES = { dbKey: "db_key", jwtSecret: "jwt_secret", refreshKey: "refresh_key" } as const;

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().min(1, "must not be empty").default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATA_DIR: z.string().min(1, "must not be empty").default("data"),
  SECRETS_DIR: z.string().min(1, "must not be empty").default("secrets"),
  PUBLIC_ORIGIN: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.url().optional()),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  STATIC_DIR: z.string().min(1).optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

const isInside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

function readSecret(name: string, file: string, check: (v: string) => string | null): string {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    throw new ConfigError(`Cannot read secret file ${file}`);
  }
  const value = raw.trim();
  const problem = check(value);
  if (problem) throw new ConfigError(`Secret file ${file} ${problem}`);
  return value;
}

function writeNewSecret(file: string): void {
  // "wx": never overwrite an existing file.
  writeFileSync(file, randomBytes(32).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
  chmodSync(file, 0o600);
}

/**
 * Validates the environment, provisions secrets and reads them.
 *
 * Secret provisioning:
 *  - no database file yet (first start): missing secret files are generated with mode 0600;
 *  - database exists but db_key is missing: throws and NEVER generates a replacement key
 *    (a new key could not open the data; the operator must restore the original);
 *  - database exists and jwt_secret/refresh_key are missing: they are regenerated (sessions are invalidated, no data loss).
 * Error messages never contain secret values. Relative paths resolve against `cwd`.
 * `generated` in the result lists the secret files created by this call.
 */
export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  options: { cwd?: string } = {},
): AppConfig & { generatedSecrets: string[] } {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "env"}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n  - ${issues.join("\n  - ")}`);
  }
  const e = parsed.data;
  if (env.TRUST_PROXY !== undefined) {
    throw new ConfigError("Invalid configuration: TRUST_PROXY was replaced by TRUSTED_PROXY_HOPS (number of trusted proxies, 0 = none)");
  }
  const cwd = options.cwd ?? process.cwd();
  const abs = (p: string) => path.resolve(cwd, p);
  const dataDir = abs(e.DATA_DIR);
  const secretsDir = abs(e.SECRETS_DIR);

  if (isInside(secretsDir, dataDir) || isInside(dataDir, secretsDir)) {
    throw new ConfigError(
      `Invalid configuration: DATA_DIR (${dataDir}) and SECRETS_DIR (${secretsDir}) must be separate, non-nested directories`,
    );
  }
  const origin = e.PUBLIC_ORIGIN === undefined ? null : new URL(e.PUBLIC_ORIGIN);
  if (origin && origin.protocol !== "http:" && origin.protocol !== "https:") {
    throw new ConfigError("Invalid configuration: PUBLIC_ORIGIN must be an http(s) origin");
  }

  const dbPath = path.join(dataDir, DB_FILE_NAME);
  const files = {
    dbKey: path.join(secretsDir, SECRET_FILE_NAMES.dbKey),
    jwtSecret: path.join(secretsDir, SECRET_FILE_NAMES.jwtSecret),
    refreshKey: path.join(secretsDir, SECRET_FILE_NAMES.refreshKey),
  };
  const dbExists = existsSync(dbPath);

  if (dbExists && !existsSync(files.dbKey)) {
    throw new ConfigError(
      `Database ${dbPath} exists but its key file ${files.dbKey} is missing. Refusing to start and not generating a new key ` +
        `(it could not decrypt existing data). Restore the original key file.`,
    );
  }

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
  const generatedSecrets: string[] = [];
  for (const file of Object.values(files)) {
    if (!existsSync(file)) {
      writeNewSecret(file);
      generatedSecrets.push(path.basename(file));
    }
  }

  const strong = (v: string) => (v.length >= 32 ? null : "must contain at least 32 characters");
  const dbKey = readSecret("db_key", files.dbKey, (v) =>
    /^[0-9a-fA-F]{64}$/.test(v) ? null : "must contain exactly 64 hex characters (256-bit key)",
  );
  return {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    dataDir,
    secretsDir,
    dbPath,
    dbKey: dbKey.toLowerCase(),
    jwtSecret: readSecret("jwt_secret", files.jwtSecret, strong),
    refreshKey: readSecret("refresh_key", files.refreshKey, strong),
    publicOrigin: origin ? origin.origin : null,
    trustedProxyHops: e.TRUSTED_PROXY_HOPS,
    staticDir: e.STATIC_DIR ? abs(e.STATIC_DIR) : null,
    logLevel: e.LOG_LEVEL,
    generatedSecrets,
  };
}
