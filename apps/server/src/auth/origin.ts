import type { AppConfig } from "../config.js";

export type OriginScheme = "http" | "https";

/** Parses a browser Origin header value: http(s) only, no path/query/userinfo. */
function parseOrigin(value: string): { scheme: OriginScheme; host: string; origin: string } | null {
  if (!/^https?:\/\/[^\s/?#@\\]+$/i.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return { scheme: url.protocol === "https:" ? "https" : "http", host: url.host, origin: url.origin };
}

/** host[:port] of the raw Host header, normalised like URL.host (lower case, default port of `scheme` dropped). */
function normaliseHost(raw: string | undefined, scheme: OriginScheme): string | null {
  if (!raw || !/^[^\s/?#@\\]+$/.test(raw)) return null;
  try {
    return new URL(`${scheme}://${raw}`).host;
  } catch {
    return null;
  }
}

export type OriginDecision = { ok: true; scheme: OriginScheme | null } | { ok: false };

/**
 * Same-origin check for /api/auth/*. The Origin's host:port must equal the raw Host header (the scheme is not
 * compared: TLS may end at a tunnel). X-Forwarded-Host is never consulted. `publicOrigin`, when configured, is one
 * extra exact origin for proxies that rewrite Host. A missing Origin is only fine for GET/HEAD (scheme null).
 * The returned scheme is the Origin's scheme and picks the refresh cookie variant.
 */
export function checkOrigin(
  publicOrigin: AppConfig["publicOrigin"],
  method: string,
  origin: string | undefined,
  host: string | undefined,
): OriginDecision {
  if (origin === undefined) return method === "GET" || method === "HEAD" ? { ok: true, scheme: null } : { ok: false };
  const parsed = parseOrigin(origin);
  if (!parsed) return { ok: false };
  if (publicOrigin !== null && origin === publicOrigin) return { ok: true, scheme: parsed.scheme };
  return normaliseHost(host, parsed.scheme) === parsed.host ? { ok: true, scheme: parsed.scheme } : { ok: false };
}
