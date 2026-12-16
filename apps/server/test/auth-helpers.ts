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
export const HTTPS_COOKIE = "__Secure-nomi_rt";
export const HTTP_COOKIE = "nomi_rt";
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

  /** The Host header defaults to the Origin's host (same-origin); override via `headers.host`. */
  const post = (
    url: string,
    o: { body?: unknown; cookie?: string; cookieName?: string; token?: string; origin?: string | null; ip?: string; headers?: Record<string, string> } = {},
  ) => {
    const origin = o.origin === undefined ? ORIGIN : o.origin;
    const parsed = origin !== null && URL.canParse(origin) ? new URL(origin) : null;
    const cookieName = o.cookieName ?? (parsed?.protocol === "https:" ? HTTPS_COOKIE : HTTP_COOKIE);
    return app.inject({
      method: "POST",
      url,
      payload: o.body === undefined ? undefined : (o.body as object),
      remoteAddress: o.ip ?? "198.51.100.7",
      headers: {
        ...(origin === null ? {} : { origin }),
        ...(parsed ? { host: parsed.host } : {}),
        ...(o.cookie ? { cookie: `${cookieName}=${o.cookie}` } : {}),
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...o.headers,
      },
    });
  };
  const cookieValue = (res: { cookies: { name: string; value: string }[] }) =>
    res.cookies.find((c) => c.name === HTTPS_COOKIE || c.name === HTTP_COOKIE)?.value;

  const login = async (username: string, password = PASSWORD, ip?: string) => {
    const res = await post("/api/auth/login", { body: { username, password }, ...(ip ? { ip } : {}) });
    const cookie = cookieValue(res);
    return { res, cookie: cookie as string, token: res.statusCode === 200 ? (res.json().accessToken as string) : "" };
  };

  const refresh = async (cookie: string | undefined) => {
    const res = await post("/api/auth/refresh", cookie ? { cookie } : {});
    return { res, cookie: cookieValue(res), token: res.statusCode === 200 ? (res.json().accessToken as string) : "" };
  };

  const get = (url: string, token?: string) =>
    app.inject({ method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {} });

  return { app, db, clock, config, addUser, post, login, refresh, get, cookieValue };
}
