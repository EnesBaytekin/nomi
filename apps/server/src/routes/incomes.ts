import { IncomeMonthParamsSchema, PutIncomeRequestSchema } from "@nomi/shared";
import type { FastifyPluginAsync } from "fastify";
import { authOf } from "../auth/hook.js";
import { parseBody, parseParams } from "../http/validate.js";
import { createIncomeRepository } from "../repositories/incomes.js";

/** /incomes */
export const incomeRoutes: FastifyPluginAsync = async (app) => {
  const repo = createIncomeRepository(app.nomi.db);
  const auth = { preHandler: app.requireAuth };

  app.get("/incomes", auth, async (req) => ({ incomes: repo.listIncomes(authOf(req).userId) }));

  app.put("/incomes/:month", auth, async (req) => {
    const { month } = parseParams(IncomeMonthParamsSchema, req);
    const { amountMinor } = parseBody(PutIncomeRequestSchema, req);
    return repo.upsertIncome(authOf(req).userId, month, amountMinor);
  });
};
