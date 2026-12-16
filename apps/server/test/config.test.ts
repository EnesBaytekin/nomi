import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/connection.js";
import { tempDir } from "./helpers.js";

const setup = () => {
  const root = tempDir();
  const env = { DATA_DIR: path.join(root, "data"), SECRETS_DIR: path.join(root, "secrets") };
  return { root, env, key: path.join(env.SECRETS_DIR, "db_key") };
};

describe("loadConfig", () => {
  it("first start generates 0600 secrets and applies defaults", () => {
    const { env, key } = setup();
    const c = loadConfig(env);
    expect(c.generatedSecrets.sort()).toEqual(["db_key", "jwt_secret", "refresh_key"]);
    expect(statSync(key).mode & 0o777).toBe(0o600);
    expect(c.dbKey).toMatch(/^[0-9a-f]{64}$/);
    expect(c).toMatchObject({ host: "127.0.0.1", port: 3000, trustedProxyHops: 0, dbPath: path.join(env.DATA_DIR, "nomi.db") });
  });

  it("does not overwrite existing secrets on later starts", () => {
    const { env, key } = setup();
    const first = loadConfig(env);
    const second = loadConfig(env);
    expect(second.generatedSecrets).toEqual([]);
    expect(second.dbKey).toBe(first.dbKey);
    expect(readFileSync(key, "utf8").trim()).toBe(first.dbKey);
  });

  it("refuses to start when a database exists but its key is missing, and never generates one", () => {
    const { env, key } = setup();
    const first = loadConfig(env);
    const handle = openDatabase({ path: first.dbPath, key: first.dbKey });
    handle.sqlite.exec("CREATE TABLE t(x)");
    handle.close();
    unlinkSync(key); // lose the key file
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig(env)).toThrow(/key file .*db_key.* is missing/);
    expect(existsSync(key)).toBe(false);
  });

  it("an existing database file with other secrets present still needs db_key", () => {
    const { env } = setup();
    mkdirSync(env.DATA_DIR, { recursive: true });
    writeFileSync(path.join(env.DATA_DIR, "nomi.db"), "x");
    expect(() => loadConfig(env)).toThrow(/Refusing to start/);
    expect(existsSync(path.join(env.SECRETS_DIR, "db_key"))).toBe(false);
  });

  it("validates everything with clear errors", () => {
    const { env } = setup();
    expect(() => loadConfig({ ...env, PORT: "abc" })).toThrow(/PORT/);
    expect(() => loadConfig({ ...env, PUBLIC_ORIGIN: "nope" })).toThrow(/PUBLIC_ORIGIN/);
    expect(() => loadConfig({ ...env, TRUSTED_PROXY_HOPS: "many" })).toThrow(/TRUSTED_PROXY_HOPS/);
    expect(() => loadConfig({ ...env, PUBLIC_ORIGIN: "ftp://x.com" })).toThrow(/PUBLIC_ORIGIN/);
    expect(() => loadConfig({ DATA_DIR: env.DATA_DIR, SECRETS_DIR: env.DATA_DIR })).toThrow(/separate/);
    expect(() => loadConfig({ DATA_DIR: env.DATA_DIR, SECRETS_DIR: path.join(env.DATA_DIR, "s") })).toThrow(/separate/);
    expect(() => loadConfig({ ...env, TRUSTED_PROXY_HOPS: "-1" })).toThrow(/TRUSTED_PROXY_HOPS/);
    expect(() => loadConfig({ ...env, TRUST_PROXY: "true" })).toThrow(/replaced by TRUSTED_PROXY_HOPS/);
    expect(loadConfig({ ...env, TRUSTED_PROXY_HOPS: "1", PUBLIC_ORIGIN: "https://nomi.example.com/x" })).toMatchObject({
      trustedProxyHops: 1,
      publicOrigin: "https://nomi.example.com",
    });
  });

  it("PUBLIC_ORIGIN is optional: unset or empty means null, http is allowed in production", () => {
    const { env } = setup();
    expect(loadConfig(env).publicOrigin).toBeNull();
    expect(loadConfig({ ...env, PUBLIC_ORIGIN: "" }).publicOrigin).toBeNull();
    expect(loadConfig({ ...env, PUBLIC_ORIGIN: "  " }).publicOrigin).toBeNull();
    expect(loadConfig({ ...env, PUBLIC_ORIGIN: "https://Nomi.Example.com" }).publicOrigin).toBe("https://nomi.example.com");
    expect(loadConfig({ ...env, NODE_ENV: "production", PUBLIC_ORIGIN: "http://192.168.1.20:3000" }).publicOrigin).toBe("http://192.168.1.20:3000");
  });

  it("rejects a malformed key file without leaking its content", () => {
    const { env, key } = setup();
    loadConfig(env);
    writeFileSync(key, "SECRETVALUE");
    try {
      loadConfig(env);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).not.toContain("SECRETVALUE");
    }
  });
});
