import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { buildApp } from "../src/app.js";
import type { Authenticate } from "../src/auth/hook.js";
import { createFixedClock } from "../src/clock.js";
import type { AppConfig } from "../src/config.js";
import { openDatabase } from "../src/db/connection.js";
import type { DbHandle } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { users } from "../src/db/schema.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

export function randomKey(): string {
  return randomBytes(32).toString("hex");
}

export function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "nomi-test-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    env: "test",
    host: "127.0.0.1",
    port: 0,
    dataDir: "/nonexistent/data",
    secretsDir: "/nonexistent/secrets",
    dbPath: ":memory:",
    dbKey: randomKey(),
    jwtSecret: randomKey(),
    refreshKey: randomKey(),
    publicOrigin: "http://localhost:5173",
    staticDir: null,
    logLevel: "silent",
    trustedProxyHops: 0,
    ...overrides,
  };
}

/** Encrypted, migrated database in a temp dir; closed automatically after each test. */
export function createTestDb(): DbHandle & { path: string; key: string } {
  const key = randomKey();
  const file = path.join(tempDir(), "test.db");
  const handle = openDatabase({ path: file, key });
  cleanups.push(() => {
    if (handle.sqlite.open) handle.close();
  });
  runMigrations(handle.db);
  return Object.assign(handle, { path: file, key });
}

export function insertUser(handle: DbHandle, id: string, username = id): void {
  handle.db
    .insert(users)
    .values({ id, username, passwordHash: "x", createdAt: 0 })
    .run();
}

/** TEST ONLY: trusts the `x-test-user` header. Never import outside tests. */
export const headerAuthenticate: Authenticate = async (req) => {
  const userId = req.headers["x-test-user"];
  if (typeof userId !== "string") throw new (await import("../src/errors.js")).AppError("UNAUTHENTICATED");
  return { userId, sessionId: "test-session" };
};

export async function createTestApp(options: { authenticate?: Authenticate; now?: number } = {}) {
  const db = createTestDb();
  const clock = createFixedClock(options.now ?? Date.UTC(2026, 0, 15, 12));
  const app = await buildApp({
    config: testConfig(),
    db: db.db,
    clock,
    logger: false,
    ...(options.authenticate ? { authenticate: options.authenticate } : {}),
  });
  cleanups.push(() => void app.close());
  return { app, db, clock };
}
