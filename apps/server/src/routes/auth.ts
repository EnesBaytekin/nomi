import cookie from "@fastify/cookie";
import {
  ChangePasswordRequestSchema,
  IdParamsSchema,
  LoginRequestSchema,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_NAME_HTTP,
  UpdateMeRequestSchema,
} from "@nomi/shared";
import type { MeResponse, SessionListResponse } from "@nomi/shared";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { checkOrigin } from "../auth/origin.js";
import type { OriginScheme } from "../auth/origin.js";
import { createAuthService } from "../auth/service.js";
import type { IssuedSession } from "../auth/service.js";
import { REFRESH_TTL_MS } from "../auth/tokens.js";
import { authOf } from "../auth/hook.js";
import { z } from "zod";
import { AppError } from "../errors.js";
import { parseBody, parseParams } from "../http/validate.js";
import { listActiveSessions, revokeSession } from "../repositories/sessions.js";
import { findUserById, setTimezone, toUser } from "../repositories/users.js";

const COOKIE_PATH = "/api/auth";
const PasswordBodySchema = z.object({
  currentPassword: ChangePasswordRequestSchema.shape.currentPassword,
  newPassword: z.string().max(1024),
});

/** /auth/* and /me. */
export const authRoutes: FastifyPluginAsync = async (app) => {
  const { config, db, clock } = app.nomi;
  await app.register(cookie);
  const service = createAuthService({ config, db, clock });
  /** Scheme of the validated Origin per request; picks the refresh cookie variant. */
  const schemes = new WeakMap<FastifyRequest, OriginScheme | null>();

  // https: __Secure- cookie (Secure). http: browsers drop Secure cookies, so a separate non-Secure cookie is used.
  // Only the variant belonging to the request's scheme is ever read, so a cookie planted over http is useless on https.
  const cookieFor = (request: FastifyRequest) => {
    const secure = schemes.get(request) === "https";
    return {
      name: secure ? REFRESH_COOKIE_NAME : REFRESH_COOKIE_NAME_HTTP,
      options: { httpOnly: true, secure, sameSite: "strict", path: COOKIE_PATH } as const,
    };
  };
  const setRefreshCookie = (request: FastifyRequest, reply: FastifyReply, issued: IssuedSession) => {
    const { name, options } = cookieFor(request);
    reply.setCookie(name, issued.refreshToken, { ...options, maxAge: REFRESH_TTL_MS / 1000 });
  };
  const clearRefreshCookie = (request: FastifyRequest, reply: FastifyReply) => {
    const { name, options } = cookieFor(request);
    reply.clearCookie(name, options);
  };
  const refreshCookieOf = (request: FastifyRequest) => request.cookies[cookieFor(request).name];
  const userAgentOf = (h: string | undefined) => (h ? h.slice(0, 256) : null);

  app.get("/me", { preHandler: app.requireAuth }, async (request): Promise<MeResponse> => {
    const user = findUserById(db, authOf(request).userId);
    if (!user) throw new AppError("UNAUTHENTICATED");
    return { user: toUser(user) };
  });

  app.patch("/me", { preHandler: app.requireAuth }, async (request): Promise<MeResponse> => {
    const body = parseBody(UpdateMeRequestSchema, request);
    const { userId } = authOf(request);
    if (body.timezone !== undefined) setTimezone(db, userId, body.timezone);
    const user = findUserById(db, userId);
    if (!user) throw new AppError("UNAUTHENTICATED");
    return { user: toUser(user) };
  });

  await app.register(
    async (auth) => {
      // Same-origin check (CSRF defence for the cookie-authenticated refresh/logout and everything else here).
      // Without an Origin (GET/HEAD only) no cookie is read or written, so the scheme stays null.
      auth.addHook("onRequest", async (request) => {
        const decision = checkOrigin(config.publicOrigin, request.method, request.headers.origin, request.headers.host);
        if (!decision.ok) throw new AppError("FORBIDDEN");
        schemes.set(request, decision.scheme);
      });

      auth.post("/login", async (request, reply) => {
        const body = parseBody(LoginRequestSchema, request);
        const issued = await service.login({
          username: body.username,
          password: body.password,
          ip: request.ip,
          userAgent: userAgentOf(request.headers["user-agent"]),
        });
        setRefreshCookie(request, reply, issued);
        return issued.body;
      });

      auth.post("/refresh", async (request, reply) => {
        try {
          const issued = await service.refresh(refreshCookieOf(request));
          setRefreshCookie(request, reply, issued);
          return issued.body;
        } catch (err) {
          if (err instanceof AppError && err.code === "UNAUTHENTICATED") clearRefreshCookie(request, reply);
          throw err;
        }
      });

      auth.post("/logout", async (request, reply) => {
        service.logoutByCookie(refreshCookieOf(request));
        clearRefreshCookie(request, reply);
        return reply.status(204).send();
      });

      auth.post("/password", { preHandler: app.requireAuth }, async (request, reply) => {
        // Parsed leniently so a short new password yields WEAK_PASSWORD (422) rather than a generic 400.
        const body = parseBody(PasswordBodySchema, request);
        const { userId, sessionId } = authOf(request);
        await service.changePassword({ userId, sessionId, ...body });
        return reply.status(204).send();
      });

      auth.get("/sessions", { preHandler: app.requireAuth }, async (request): Promise<SessionListResponse> => {
        const { userId, sessionId } = authOf(request);
        return {
          sessions: listActiveSessions(db, userId, clock.now()).map((s) => ({
            id: s.id,
            createdAt: s.createdAt,
            lastSeenAt: s.lastSeenAt,
            expiresAt: s.expiresAt,
            userAgent: s.userAgent,
            current: s.id === sessionId,
          })),
        };
      });

      auth.delete("/sessions/:id", { preHandler: app.requireAuth }, async (request, reply) => {
        const { id } = parseParams(IdParamsSchema, request);
        const { userId, sessionId } = authOf(request);
        if (!revokeSession(db, userId, id, clock.now())) throw new AppError("NOT_FOUND");
        if (id === sessionId) clearRefreshCookie(request, reply);
        return reply.status(204).send();
      });
    },
    { prefix: "/auth" },
  );
};
