import { ErrorResponseSchema, HealthResponseSchema } from "@nomi/shared";
import { describe, expect, it } from "vitest";
import { AppError } from "../src/errors.js";
import { createTestApp, headerAuthenticate } from "./helpers.js";

describe("app", () => {
  it("GET /api/health uses the injected clock and requires no auth", async () => {
    const { app, clock } = await createTestApp({ now: 1_800_000_000_000 });
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(HealthResponseSchema.parse(res.json())).toEqual({ status: "ok", time: 1_800_000_000_000 });
    clock.advance(5000);
    expect((await app.inject({ url: "/api/health" })).json().time).toBe(1_800_000_005_000);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("unknown routes use the uniform error shape", async () => {
    const { app } = await createTestApp();
    const res = await app.inject({ url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(ErrorResponseSchema.parse(res.json()).error.code).toBe("NOT_FOUND");
  });

  it("malformed JSON and thrown errors map to stable codes", async () => {
    const { app } = await createTestApp();
    app.post("/api/_t/json", async () => ({}));
    app.get("/api/_t/boom", async () => {
      throw new Error("secret internals");
    });
    app.get("/api/_t/app", async () => {
      throw new AppError("CATEGORY_NOT_EMPTY");
    });
    const bad = await app.inject({ method: "POST", url: "/api/_t/json", headers: { "content-type": "application/json" }, payload: "{oops" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("VALIDATION_ERROR");
    const boom = await app.inject({ url: "/api/_t/boom" });
    expect(boom.statusCode).toBe(500);
    expect(JSON.stringify(boom.json())).not.toContain("secret internals");
    expect(ErrorResponseSchema.parse(boom.json()).error.code).toBe("INTERNAL_ERROR");
    const conflict = await app.inject({ url: "/api/_t/app" });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("CATEGORY_NOT_EMPTY");
  });
});

describe("auth hook", () => {
  it("rejects by default", async () => {
    const { app } = await createTestApp();
    app.get("/api/_t/private", { preHandler: app.requireAuth }, async () => ({ ok: true }));
    const res = await app.inject({ url: "/api/_t/private", headers: { "x-test-user": "alice", authorization: "Bearer anything" } });
    expect(res.statusCode).toBe(401);
    expect(ErrorResponseSchema.parse(res.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("exposes userId to handlers when an authenticator is injected", async () => {
    const { app } = await createTestApp({ authenticate: headerAuthenticate });
    const { authOf } = await import("../src/auth/hook.js");
    app.get("/api/_t/me", { preHandler: app.requireAuth }, async (req) => ({ userId: authOf(req).userId }));
    expect((await app.inject({ url: "/api/_t/me" })).statusCode).toBe(401);
    const ok = await app.inject({ url: "/api/_t/me", headers: { "x-test-user": "alice" } });
    expect(ok.json()).toEqual({ userId: "alice" });
  });
});
