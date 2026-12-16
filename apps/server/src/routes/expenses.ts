import type { FastifyPluginAsync } from "fastify";

/**
 * /expenses (WP: expenses)
 * Not implemented yet. Protected routes use `{ preHandler: app.requireAuth }` and `authOf(request).userId`;
 * validate input with the shared Zod schemas via `parseBody/parseQuery/parseParams`; all SQL goes in repositories.
 */
export const expenseRoutes: FastifyPluginAsync = async (_app) => {};
