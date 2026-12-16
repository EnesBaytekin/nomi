import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterEach } from "vitest";
import { buildApp } from "../src/app.js";
import { createAuthenticator } from "../src/auth/authenticator.js";
import { hashPassword } from "../src/auth/password.js";
import { createFixedClock } from "../src/clock.js";
import type { AppConfig } from "../src/config.js";
import { createUserWithSeed } from "../src/repositories/users.js";
import { createTestDb, testConfig } from "./helpers.js";

export const PASSWORD = "correct horse battery";
export const ORIGIN = "http://localhost:5173";
export const DAY = 24 * 3600 * 1000;

const apps: FastifyInstance[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

/** App wired with the REAL authenticator and a fake clock. Use this in tests that need real login/sessions. */
export async function createAuthApp(options: { config?: Partial<AppConfig>; now?: number } = {}) {
  const db = createTestDb();
  const clock = createFixedClock(options.now ?? Date.UTC(2026, 0, 15, 12));
  const config = testConfig(options.config);
  const app = await buildApp({
    config,
    db: db.db,
    clock,
    logger: false,
    authenticate: createAuthenticator({ config, db: db.db, clock }),
  });
  apps.push(app);

  const addUser = async (username: string, password = PASSWORD) =>
    createUserWithSeed(db.db, { id: randomUUID(), username, passwordHash: await hashPassword(password), now: clock.now() });

  const post = (url: string, o: { body?: unknown; cookie?: string; token?: string; origin?: string | null; ip?: string; headers?: Record<string, string> } = {}) =>
    app.inject({
      method: "POST",
      url,
      payload: o.body === undefined ? undefined : (o.body as object),
      remoteAddress: o.ip ?? "198.51.100.7",
      headers: {
        ...(o.origin === null ? {} : { origin: o.origin ?? ORIGIN }),
        ...(o.cookie ? { cookie: `__Secure-nomi_rt=${o.cookie}` } : {}),
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...o.headers,
      },
    });

  const login = async (username: string, password = PASSWORD, ip?: string) => {
    const res = await post("/api/auth/login", { body: { username, password }, ...(ip ? { ip } : {}) });
    const cookie = res.cookies.find((c) => c.name === "__Secure-nomi_rt")?.value;
    return { res, cookie: cookie as string, token: res.statusCode === 200 ? (res.json().accessToken as string) : "" };
  };

  const refresh = async (cookie: string | undefined) => {
    const res = await post("/api/auth/refresh", cookie ? { cookie } : {});
    return { res, cookie: res.cookies.find((c) => c.name === "__Secure-nomi_rt")?.value, token: res.statusCode === 200 ? (res.json().accessToken as string) : "" };
  };

  const get = (url: string, token?: string) =>
    app.inject({ method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {} });

  return { app, db, clock, config, addUser, post, login, refresh, get };
}
