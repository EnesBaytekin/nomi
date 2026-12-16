import Fastify from "fastify";
import type { FastifyError, FastifyInstance } from "fastify";
import type { ErrorResponse } from "@nomi/shared";
import { ERROR_MESSAGES } from "@nomi/shared";
import { ZodError } from "zod";
import { authOf, rejectAllAuthenticate } from "./auth/hook.js";
import type { Authenticate } from "./auth/hook.js";
import { systemClock } from "./clock.js";
import type { Clock } from "./clock.js";
import type { AppConfig } from "./config.js";
import type { Db } from "./db/connection.js";
import { AppError } from "./errors.js";
import { zodDetails } from "./http/validate.js";
import { registerRoutes } from "./routes/index.js";
import { registerWebApp } from "./static.js";

/** Shared dependencies, reachable in every route module as `app.nomi`. */
export interface AppDeps {
  config: AppConfig;
  db: Db;
  clock: Clock;
}

declare module "fastify" {
  interface FastifyInstance {
    nomi: AppDeps;
  }
}

export interface BuildAppOptions {
  config: AppConfig;
  db: Db;
  clock?: Clock;
  /** Authentication strategy. Defaults to rejecting every request. */
  authenticate?: Authenticate;
  /** Fastify logger override (tests pass `false`). Defaults to config.logLevel. */
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { config, db } = options;
  const clock = options.clock ?? systemClock;
  const authenticate = options.authenticate ?? rejectAllAuthenticate;

  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : { level: config.logLevel, redact: ["req.headers.authorization", "req.headers.cookie"] },
    // A hop COUNT, never `true`: `true` would believe the whole (client-spoofable) X-Forwarded-For chain.
    trustProxy: trustFirstHops(config.trustedProxyHops),
    bodyLimit: 64 * 1024,
    genReqId: () => crypto.randomUUID(),
  });

  app.decorate("nomi", { config, db, clock } satisfies AppDeps);
  app.decorateRequest("auth", null);
  app.decorate("requireAuth", async (request) => {
    request.auth = await authenticate(request);
    // Sanity guard against a buggy authenticator.
    authOf(request);
  });

  app.addHook("onSend", async (request, reply) => {
    if (request.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
  });

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send(errorBody("NOT_FOUND", ERROR_MESSAGES.NOT_FOUND, undefined, request.id));
  });

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof AppError) {
      if (error.headers) reply.headers(error.headers);
      return reply
        .status(error.statusCode)
        .send(errorBody(error.code, error.message, error.details, request.id));
    }
    if (error instanceof ZodError) {
      return reply
        .status(400)
        .send(errorBody("VALIDATION_ERROR", ERROR_MESSAGES.VALIDATION_ERROR, zodDetails(error), request.id));
    }
    const status = (error as FastifyError).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      // Fastify's own client errors: malformed JSON, wrong content type, body too large...
      return reply.status(400).send(errorBody("VALIDATION_ERROR", ERROR_MESSAGES.VALIDATION_ERROR, undefined, request.id));
    }
    request.log.error({ err: error }, "unhandled error");
    return reply.status(500).send(errorBody("INTERNAL_ERROR", ERROR_MESSAGES.INTERNAL_ERROR, undefined, request.id));
  });

  await app.register(registerRoutes, { prefix: "/api" });
  await registerWebApp(app, config);
  return app;
}

function errorBody(
  code: ErrorResponse["error"]["code"],
  message: string,
  details: ErrorResponse["error"]["details"],
  requestId: string,
): ErrorResponse {
  return { error: { code, message, ...(details ? { details } : {}), requestId } };
}

/** hop 0 is the socket peer; trusting N hops believes the N addresses nearest to us and nothing further left. */
function trustFirstHops(hops: number): false | ((address: string, hop: number) => boolean) {
  return hops > 0 ? (_address, hop) => hop < hops : false;
}
