import { createHmac, timingSafeEqual } from "node:crypto";
import { ACCESS_TOKEN_TTL_SECONDS } from "@nomi/shared";
import { SignJWT, jwtVerify } from "jose";
import type { Clock } from "../clock.js";

export const REFRESH_TTL_MS = 7 * 24 * 3600 * 1000;
/** A previous generation is still accepted this long after the current one was confirmed. */
export const CONFIRM_GRACE_MS = 60_000;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const REFRESH_RE = new RegExp(`^(${UUID})\\.(\\d{1,9})\\.([A-Za-z0-9_-]{43})$`);

export interface AccessClaims {
  userId: string;
  sessionId: string;
  gen: number;
}

export interface TokenKeys {
  jwtSecret: string;
  refreshKey: string;
}

export function createTokens(keys: TokenKeys, clock: Clock) {
  const jwtKey = new TextEncoder().encode(keys.jwtSecret);

  const mac = (sid: string, gen: number): string =>
    createHmac("sha256", keys.refreshKey).update(`${sid}|${gen}`).digest("base64url");

  return {
    async signAccess(claims: AccessClaims): Promise<string> {
      const iat = Math.floor(clock.now() / 1000);
      return new SignJWT({ sid: claims.sessionId, gen: claims.gen })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setSubject(claims.userId)
        .setIssuedAt(iat)
        .setExpirationTime(iat + ACCESS_TOKEN_TTL_SECONDS)
        .sign(jwtKey);
    },

    /** Returns null for anything wrong: signature, algorithm, expiry, shape. */
    async verifyAccess(token: string): Promise<AccessClaims | null> {
      try {
        const { payload } = await jwtVerify(token, jwtKey, {
          algorithms: ["HS256"], // pinned: never accept "none" or other algorithms
          currentDate: new Date(clock.now()),
          requiredClaims: ["sub", "exp", "iat"],
        });
        const { sub, sid, gen } = payload;
        if (typeof sub !== "string" || typeof sid !== "string" || typeof gen !== "number" || !Number.isInteger(gen)) {
          return null;
        }
        return { userId: sub, sessionId: sid, gen };
      } catch {
        return null;
      }
    },

    signRefresh(sessionId: string, gen: number): string {
      return `${sessionId}.${gen}.${mac(sessionId, gen)}`;
    },

    /** Parses and authenticates (constant-time MAC compare). Null if malformed or the MAC is wrong. */
    verifyRefresh(token: string): { sessionId: string; gen: number } | null {
      if (token.length > 120) return null;
      const m = REFRESH_RE.exec(token);
      if (!m) return null;
      const sessionId = m[1]!;
      const gen = Number(m[2]);
      const given = Buffer.from(m[3]!, "base64url");
      const expected = Buffer.from(mac(sessionId, gen), "base64url");
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      return { sessionId, gen };
    },
  };
}

export type Tokens = ReturnType<typeof createTokens>;
