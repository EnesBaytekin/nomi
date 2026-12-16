import type { FastifyPluginAsync } from "fastify";

/**
 * /incomes (WP: incomes)
 * Not implemented yet. Protected routes use `{ preHandler: app.requireAuth }` and `authOf(request).userId`;
 * validate input with the shared Zod schemas via `parseBody/parseQuery/parseParams`; all SQL goes in repositories.
 */
export const incomeRoutes: FastifyPluginAsync = async (_app) => {};
