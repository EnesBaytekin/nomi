import type { AppConfig } from "../config.js";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Origins accepted on /api/auth/*: exactly `publicOrigin`. Outside production, when it is a loopback address
 * (the documented dev setup: Vite on localhost:5173 proxying /api), the other loopback spellings with the same
 * scheme and port are accepted too, so opening 127.0.0.1:5173 instead of localhost:5173 also works.
 */
export function allowedOrigins(config: Pick<AppConfig, "publicOrigin" | "env">): Set<string> {
  const allowed = new Set([config.publicOrigin]);
  if (config.env === "production") return allowed;
  const url = new URL(config.publicOrigin);
  if (LOOPBACK.has(url.hostname)) {
    for (const host of LOOPBACK) allowed.add(`${url.protocol}//${host}${url.port ? `:${url.port}` : ""}`);
  }
  return allowed;
}

/** Safe methods may omit Origin; any Origin that is present must match exactly (so "null" is rejected). */
export function originAllowed(allowed: Set<string>, method: string, origin: string | undefined): boolean {
  if (origin === undefined) return method === "GET" || method === "HEAD";
  return allowed.has(origin);
}
