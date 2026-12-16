import {
  CreateCategoryRequestSchema,
  CreateTypeRequestSchema,
  IdParamsSchema,
  ListTypesQuerySchema,
  UpdateCategoryRequestSchema,
  UpdateTypeRequestSchema,
} from "@nomi/shared";
import type { DeleteTypeResponse } from "@nomi/shared";
import type { FastifyPluginAsync } from "fastify";
import { authOf } from "../auth/hook.js";
import { parseBody, parseParams, parseQuery } from "../http/validate.js";
import { createCatalogRepository } from "../repositories/catalog.js";

/** /categories, /types */
export const catalogRoutes: FastifyPluginAsync = async (app) => {
  const repo = createCatalogRepository(app.nomi.db, app.nomi.clock);
  const auth = { preHandler: app.requireAuth };

  app.get("/categories", auth, async (req) => ({ categories: repo.listCategories(authOf(req).userId) }));

  app.post("/categories", auth, async (req, reply) => {
    const body = parseBody(CreateCategoryRequestSchema, req);
    return reply.status(201).send(repo.createCategory(authOf(req).userId, body));
  });

  app.patch("/categories/:id", auth, async (req) => {
    const { id } = parseParams(IdParamsSchema, req);
    return repo.updateCategory(authOf(req).userId, id, parseBody(UpdateCategoryRequestSchema, req));
  });

  app.delete("/categories/:id", auth, async (req, reply) => {
    const { id } = parseParams(IdParamsSchema, req);
    repo.deleteCategory(authOf(req).userId, id);
    return reply.status(204).send();
  });

  app.get("/types", auth, async (req) => {
    const { includeArchived } = parseQuery(ListTypesQuerySchema, req);
    return { types: repo.listTypes(authOf(req).userId, includeArchived) };
  });

  app.post("/types", auth, async (req, reply) => {
    const body = parseBody(CreateTypeRequestSchema, req);
    return reply.status(201).send(repo.createType(authOf(req).userId, body));
  });

  app.patch("/types/:id", auth, async (req) => {
    const { id } = parseParams(IdParamsSchema, req);
    return repo.updateType(authOf(req).userId, id, parseBody(UpdateTypeRequestSchema, req));
  });

  app.delete("/types/:id", auth, async (req): Promise<DeleteTypeResponse> => {
    const { id } = parseParams(IdParamsSchema, req);
    return { result: repo.deleteType(authOf(req).userId, id) };
  });

};
