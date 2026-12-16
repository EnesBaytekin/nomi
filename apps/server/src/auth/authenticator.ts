import type { FastifyRequest } from "fastify";
import type { Clock } from "../clock.js";
import type { AppConfig } from "../config.js";
import type { Db } from "../db/connection.js";
import { AppError } from "../errors.js";
import { confirmGen, getSessionWithUser, touchSession } from "../repositories/sessions.js";
import type { Authenticate } from "./hook.js";
import { createTokens } from "./tokens.js";

const TOUCH_INTERVAL_MS = 60_000;

export interface AuthenticatorDeps {
  config: Pick<AppConfig, "jwtSecret" | "refreshKey">;
  db: Db;
  clock: Clock;
}

/**
 * The real `Authenticate`: verifies the Bearer JWT (HS256 only), then checks the session row on every request
 * (revoked, expired, user disabled), so revocation is immediate. First use of an access token carrying the
 * session's current generation confirms that generation (see the refresh rules in docs/architecture.md).
 *
 * Usage: `buildApp({ config, db, clock, authenticate: createAuthenticator({ config, db, clock }) })`.
 */
export function createAuthenticator({ config, db, clock }: AuthenticatorDeps): Authenticate {
  const tokens = createTokens(config, clock);
  return async (request: FastifyRequest) => {
    const header = request.headers.authorization;
    const m = typeof header === "string" ? /^Bearer ([A-Za-z0-9._-]+)$/i.exec(header) : null;
    if (!m) throw new AppError("UNAUTHENTICATED");
    const claims = await tokens.verifyAccess(m[1]!);
    if (!claims) throw new AppError("UNAUTHENTICATED");

    const now = clock.now();
    const row = getSessionWithUser(db, claims.sessionId);
    if (
      !row ||
      row.session.userId !== claims.userId ||
      row.session.revokedAt !== null ||
      row.session.expiresAt <= now ||
      row.userDisabledAt !== null
    ) {
      throw new AppError("UNAUTHENTICATED");
    }
    const { session } = row;
    if (claims.gen === session.gen && session.genConfirmedAt === null) {
      confirmGen(db, session.id, claims.gen, now);
    } else if (now - session.lastSeenAt > TOUCH_INTERVAL_MS) {
      touchSession(db, session.id, now);
    }
    return { userId: session.userId, sessionId: session.id };
  };
}
