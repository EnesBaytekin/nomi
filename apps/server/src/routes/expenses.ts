import { CreateExpenseRequestSchema, IdParamsSchema, ListExpensesQuerySchema, UpdateExpenseRequestSchema } from "@nomi/shared";
import type { FastifyPluginAsync } from "fastify";
import { authOf } from "../auth/hook.js";
import { parseBody, parseParams, parseQuery } from "../http/validate.js";
import { createExpenseRepository } from "../repositories/expenses.js";

/** /expenses */
export const expenseRoutes: FastifyPluginAsync = async (app) => {
  const repo = createExpenseRepository(app.nomi.db, app.nomi.clock);
  const auth = { preHandler: app.requireAuth };

  app.get("/expenses", auth, async (req) => repo.listExpenses(authOf(req).userId, parseQuery(ListExpensesQuerySchema, req)));

  app.post("/expenses", auth, async (req, reply) => {
    const body = parseBody(CreateExpenseRequestSchema, req);
    const { expense, created } = repo.createExpense(authOf(req).userId, body);
    return reply.status(created ? 201 : 200).send(expense);
  });

  app.patch("/expenses/:id", auth, async (req) => {
    const { id } = parseParams(IdParamsSchema, req);
    return repo.updateExpense(authOf(req).userId, id, parseBody(UpdateExpenseRequestSchema, req));
  });

  app.delete("/expenses/:id", auth, async (req, reply) => {
    const { id } = parseParams(IdParamsSchema, req);
    repo.deleteExpense(authOf(req).userId, id);
    return reply.status(204).send();
  });
};
