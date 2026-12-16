import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../errors.js";

/** What every authenticated route needs. */
export interface AuthContext {
  userId: string;
  sessionId: string;
}

/**
 * Pluggable authentication. The real implementation (JWT + session row check) is provided later via
 * `buildApp({ authenticate })`. It must resolve to an AuthContext or throw AppError("UNAUTHENTICATED").
 */
export type Authenticate = (request: FastifyRequest) => Promise<AuthContext>;

/** Default: rejects everything. Production code must never fall back to anything more permissive. */
export const rejectAllAuthenticate: Authenticate = async () => {
  throw new AppError("UNAUTHENTICATED");
};

declare module "fastify" {
  interface FastifyRequest {
    /** Set by `app.requireAuth`. Use `requireAuth(request)` for a non-optional value. */
    auth: AuthContext | null;
  }
  interface FastifyInstance {
    /** preHandler for protected routes: `{ preHandler: app.requireAuth }`. */
    requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

/** Typed accessor for handlers behind `app.requireAuth`; throws if the hook was forgotten. */
export function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw new AppError("UNAUTHENTICATED");
  return request.auth;
}
