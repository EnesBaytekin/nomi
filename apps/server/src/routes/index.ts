import type { FastifyPluginAsync } from "fastify";
import { authRoutes } from "./auth.js";
import { catalogRoutes } from "./catalog.js";
import { expenseRoutes } from "./expenses.js";
import { healthRoutes } from "./health.js";
import { incomeRoutes } from "./incomes.js";
import { statsRoutes } from "./stats.js";

/**
 * Mounted under `/api`. Each module owns its own files, so work packages do not collide:
 *   auth.ts      /auth/*, /me
 *   catalog.ts   /categories, /types
 *   expenses.ts  /expenses
 *   incomes.ts   /incomes
 *   stats.ts     /stats/*
 */
export const registerRoutes: FastifyPluginAsync = async (app) => {
  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(catalogRoutes);
  await app.register(expenseRoutes);
  await app.register(incomeRoutes);
  await app.register(statsRoutes);
};
