import type { FastifyPluginAsync } from "fastify";

/**
 * /auth/*, /me (WP: auth)
 * Not implemented yet. Protected routes use `{ preHandler: app.requireAuth }` and `authOf(request).userId`;
 * validate input with the shared Zod schemas via `parseBody/parseQuery/parseParams`; all SQL goes in repositories.
 */
export const authRoutes: FastifyPluginAsync = async (_app) => {};
