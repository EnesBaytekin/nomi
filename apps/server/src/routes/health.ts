import type { HealthResponse } from "@nomi/shared";
import type { FastifyPluginAsync } from "fastify";

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get("/health", async (_request, reply) => {
    const time = app.nomi.clock.now();
    try {
      app.nomi.db.$client.prepare("SELECT 1").get();
      return { status: "ok", time } satisfies HealthResponse;
    } catch (err) {
      app.log.error({ err }, "health check failed");
      return reply.status(503).send({ status: "error", time } satisfies HealthResponse);
    }
  });
};
