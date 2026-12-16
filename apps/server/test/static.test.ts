import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { CONTENT_SECURITY_POLICY } from "../src/static.js";
import { createTestDb, testConfig, tempDir } from "./helpers.js";

async function makeApp(env: "test" | "production" = "test", withStatic = true) {
  const root = tempDir();
  mkdirSync(path.join(root, "assets"));
  writeFileSync(path.join(root, "index.html"), "<!doctype html><title>nomi</title><div id=root></div>");
  writeFileSync(path.join(root, "assets", "index-abc123.js"), "console.log(1)");
  writeFileSync(path.join(root, "sw.js"), "// sw");
  writeFileSync(path.join(root, "manifest.webmanifest"), "{}");
  writeFileSync(path.join(root, "icon.png"), "png");
  writeFileSync(path.join(root, ".secret"), "hidden");
  const db = createTestDb();
  const app = await buildApp({ config: testConfig({ env, staticDir: withStatic ? root : null }), db: db.db, logger: false });
  return app;
}

describe("static web app", () => {
  let app: Awaited<ReturnType<typeof makeApp>>;
  beforeEach(async () => {
    app = await makeApp();
  });
  afterEach(async () => {
    await app.close();
  });

  it("serves index.html at / with revalidation", async () => {
    const res = await app.inject("/");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toBe("no-cache");
    expect(res.body).toContain('id=root');
  });

  it("falls back to index.html for client routes", async () => {
    for (const url of ["/statistics", "/harcamalar/2026-01?x=1", "/a/b/c"]) {
      const res = await app.inject(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.body).toContain("<title>nomi</title>");
      expect(res.headers["cache-control"]).toBe("no-cache");
    }
    const head = await app.inject({ method: "HEAD", url: "/statistics" });
    expect(head.statusCode).toBe(200);
  });

  it("keeps JSON 404 for unknown /api paths and real 404 for missing files", async () => {
    for (const url of ["/api/nope", "/api/nope/deeper", "/api", "/api/"]) {
      const res = await app.inject(url);
      expect(res.statusCode, url).toBe(404);
      expect(res.headers["content-type"]).toContain("application/json");
      expect(res.json().error.code).toBe("NOT_FOUND");
    }
    const missing = await app.inject("/assets/old-hash.js");
    expect(missing.statusCode).toBe(404);
    expect(missing.body).not.toContain("<title>");
    expect((await app.inject("/.secret")).body).not.toContain("hidden"); // dotfiles are never served
  });

  it("caches hashed assets forever and everything else with revalidation", async () => {
    const asset = await app.inject("/assets/index-abc123.js");
    expect(asset.statusCode).toBe(200);
    expect(asset.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    for (const url of ["/sw.js", "/manifest.webmanifest", "/index.html", "/icon.png"]) {
      const res = await app.inject(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.headers["cache-control"], url).toBe("no-cache");
    }
  });

  it("does not allow path traversal", async () => {
    const res = await app.inject("/assets/..%2f..%2fetc/passwd");
    expect(res.body).not.toContain("root:"); // at most the SPA shell, never a file outside the root
    expect(res.body).toContain("<title>nomi</title>");
  });

  it("sends strict security headers on pages, assets and API errors", async () => {
    for (const url of ["/", "/assets/index-abc123.js", "/api/nope", "/api/health"]) {
      const res = await app.inject(url);
      expect(res.headers["content-security-policy"], url).toBe(CONTENT_SECURITY_POLICY);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("no-referrer");
      expect(res.headers["strict-transport-security"]).toBeUndefined();
    }
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/script-src[^;]*unsafe/);
    expect(CONTENT_SECURITY_POLICY).not.toContain("*");
  });

  it("adds HSTS only in production", async () => {
    const prod = await makeApp("production");
    expect((await prod.inject("/")).headers["strict-transport-security"]).toBeDefined();
    await prod.close();
  });
});

describe("without staticDir", () => {
  it("serves only the API but still sends security headers", async () => {
    const app = await makeApp("test", false);
    const res = await app.inject("/anything");
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("NOT_FOUND");
    expect(res.headers["content-security-policy"]).toBeDefined();
    await app.close();
  });
});
