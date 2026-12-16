import type { FastifyPluginAsync } from "fastify";

/**
 * /stats/* (WP: stats)
 * Not implemented yet. Protected routes use `{ preHandler: app.requireAuth }` and `authOf(request).userId`;
 * validate input with the shared Zod schemas via `parseBody/parseQuery/parseParams`; all SQL goes in repositories.
 */
export const statsRoutes: FastifyPluginAsync = async (_app) => {};
