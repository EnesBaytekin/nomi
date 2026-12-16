import { randomUUID } from "node:crypto";
import { ACCESS_TOKEN_TTL_SECONDS, MIN_PASSWORD_LENGTH } from "@nomi/shared";
import type { AuthTokenResponse } from "@nomi/shared";
import type { Clock } from "../clock.js";
import type { AppConfig } from "../config.js";
import type { Db } from "../db/connection.js";
import { AppError } from "../errors.js";
import {
  advanceGen,
  extendSession,
  getSessionWithUser,
  insertSession,
  pruneSessions,
  revokeAllForUser,
  revokeSessionById,
} from "../repositories/sessions.js";
import { findUserById, findUserByUsername, setPasswordHash, toUser } from "../repositories/users.js";
import { createPasswordChangeBackoff, LoginThrottle } from "./login-throttle.js";
import { dummyVerify, hashPassword, verifyPassword } from "./password.js";
import { CONFIRM_GRACE_MS, REFRESH_TTL_MS, createTokens } from "./tokens.js";

export interface AuthServiceDeps {
  config: Pick<AppConfig, "jwtSecret" | "refreshKey">;
  db: Db;
  clock: Clock;
}

export interface IssuedSession {
  body: AuthTokenResponse;
  /** Value for the refresh cookie. */
  refreshToken: string;
}

export type AuthService = ReturnType<typeof createAuthService>;

function retryHeaders(seconds: number): Record<string, string> {
  return { "Retry-After": String(seconds) };
}

export function createAuthService({ config, db, clock }: AuthServiceDeps) {
  const tokens = createTokens(config, clock);
  const throttle = new LoginThrottle(clock);
  const passwordBackoff = createPasswordChangeBackoff(clock);

  async function issue(userId: string, sessionId: string, gen: number): Promise<IssuedSession> {
    const user = findUserById(db, userId);
    if (!user) throw new AppError("UNAUTHENTICATED");
    return {
      body: {
        accessToken: await tokens.signAccess({ userId, sessionId, gen }),
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        user: toUser(user),
      },
      refreshToken: tokens.signRefresh(sessionId, gen),
    };
  }

  return {
    tokens,
    throttle,

    async login(input: { username: string; password: string; ip: string; userAgent: string | null }): Promise<IssuedSession> {
      const wait = throttle.admit(input.ip, input.username);
      if (wait !== null) throw new AppError("RATE_LIMITED", { headers: retryHeaders(wait) });

      const user = findUserByUsername(db, input.username);
      const ok = user ? await verifyPassword(user.passwordHash, input.password) : await dummyVerify(input.password);
      if (!user || !ok) throw new AppError("INVALID_CREDENTIALS");
      // Only after the password proved correct, so a wrong guess never reveals that an account is disabled.
      if (user.disabledAt !== null) throw new AppError("USER_DISABLED");

      throttle.succeed(input.ip, input.username);
      const now = clock.now();
      const sessionId = randomUUID();
      const gen = 1;
      db.transaction((tx) => {
        insertSession(tx, { id: sessionId, userId: user.id, gen, expiresAt: now + REFRESH_TTL_MS, now, userAgent: input.userAgent });
        pruneSessions(tx, user.id, now);
      });
      return issue(user.id, sessionId, gen);
    },

    /** Generation-based refresh (docs/architecture.md, Auth). Throws UNAUTHENTICATED for every failure. */
    async refresh(cookie: string | undefined): Promise<IssuedSession> {
      const parsed = cookie ? tokens.verifyRefresh(cookie) : null;
      if (!parsed) throw new AppError("UNAUTHENTICATED");
      const now = clock.now();

      type Outcome = { kind: "ok"; userId: string; gen: number } | { kind: "fail" };
      const outcome = db.transaction(
        (tx): Outcome => {
          const row = getSessionWithUser(tx, parsed.sessionId);
          if (!row) return { kind: "fail" };
          const { session } = row;
          if (session.revokedAt !== null || session.expiresAt <= now || row.userDisabledAt !== null) return { kind: "fail" };
          const expiresAt = now + REFRESH_TTL_MS;

          if (parsed.gen === session.gen) {
            advanceGen(tx, session.id, session.gen + 1, expiresAt, now);
            return { kind: "ok", userId: session.userId, gen: session.gen + 1 };
          }
          const retry =
            parsed.gen === session.gen - 1 &&
            (session.genConfirmedAt === null || now - session.genConfirmedAt < CONFIRM_GRACE_MS);
          if (retry) {
            extendSession(tx, session.id, expiresAt, now);
            return { kind: "ok", userId: session.userId, gen: session.gen };
          }
          revokeSessionById(tx, session.id, now); // reuse of an old token: kill the session
          return { kind: "fail" };
        },
        { behavior: "immediate" },
      );
      if (outcome.kind === "fail") throw new AppError("UNAUTHENTICATED");
      return issue(outcome.userId, parsed.sessionId, outcome.gen);
    },

    /** Revokes the session a refresh cookie belongs to (valid MAC required). Never throws on bad input. */
    logoutByCookie(cookie: string | undefined): void {
      const parsed = cookie ? tokens.verifyRefresh(cookie) : null;
      if (parsed) revokeSessionById(db, parsed.sessionId, clock.now());
    },

    async changePassword(input: {
      userId: string;
      sessionId: string;
      currentPassword: string;
      newPassword: string;
    }): Promise<void> {
      const wait = Math.ceil(passwordBackoff.retryAfterMs(input.userId) / 1000);
      if (wait > 0) throw new AppError("RATE_LIMITED", { headers: retryHeaders(wait) });
      passwordBackoff.hit(input.userId);

      const user = findUserById(db, input.userId);
      if (!user) throw new AppError("UNAUTHENTICATED");
      if (!(await verifyPassword(user.passwordHash, input.currentPassword))) throw new AppError("INVALID_CREDENTIALS");
      if (input.newPassword.length < MIN_PASSWORD_LENGTH) throw new AppError("WEAK_PASSWORD");
      passwordBackoff.reset(input.userId);

      const newHash = await hashPassword(input.newPassword);
      const now = clock.now();
      db.transaction((tx) => {
        setPasswordHash(tx, user.id, newHash);
        revokeAllForUser(tx, user.id, now, input.sessionId);
      });
    },
  };
}
