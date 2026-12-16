import { describe, expect, it, vi } from "vitest";
import { createAuthClient } from "../src/lib/auth";
import { ApiError } from "../src/lib/errors";
import { apiError, json, tokenResponse } from "./helpers";

function setup(handler: (url: string, init: RequestInit, n: number) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return handler(String(url), init ?? {}, calls.length);
  });
  let t = 1_000_000;
  const storage = new Map<string, string>();
  const client = createAuthClient({
    fetchFn: fetchFn as unknown as typeof fetch,
    now: () => t,
    locks: null,
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => void storage.set(k, v),
      removeItem: (k) => void storage.delete(k),
    },
  });
  return { client, calls, fetchFn, storage, advance: (ms: number) => (t += ms) };
}

const refreshCalls = (calls: { url: string }[]) => calls.filter((c) => c.url === "/api/auth/refresh").length;

describe("refresh outcomes", () => {
  it("definitive 401 from refresh signs out", async () => {
    const { client, storage } = setup(() => apiError("UNAUTHENTICATED", 401));
    storage.set("nomi.lastUser", JSON.stringify({ id: "u", username: "a" }));
    await client.bootstrap();
    expect(client.getState().status).toBe("anon");
    expect(storage.has("nomi.lastUser")).toBe(false);
  });

  it("network error keeps the user in the app", async () => {
    const { client, storage } = setup(() => {
      throw new TypeError("Failed to fetch");
    });
    storage.set("nomi.lastUser", JSON.stringify({ id: "u", username: "a" }));
    await client.bootstrap();
    expect(client.getState().status).toBe("authed");
    expect(client.getState().hasToken).toBe(false);
    expect(storage.has("nomi.lastUser")).toBe(true);
  });

  it("5xx keeps the user in the app", async () => {
    const { client, storage } = setup(() => apiError("INTERNAL_ERROR", 500));
    storage.set("nomi.lastUser", JSON.stringify({ id: "u", username: "a" }));
    await client.bootstrap();
    expect(client.getState().status).toBe("authed");
  });

  it("cold start without a known user and unreachable server ends on login without forgetting anything", async () => {
    const { client } = setup(() => apiError("SERVICE_UNAVAILABLE", 503));
    await client.bootstrap();
    expect(client.getState().status).toBe("anon");
    // a later resume retries (not a definitive sign-out)
    await client.resume();
  });

  it("successful refresh stores the token in memory only", async () => {
    const { client, storage } = setup(() => json(tokenResponse(1)));
    await client.bootstrap();
    expect(client.getToken()).toBe("token-1");
    expect(client.getState().status).toBe("authed");
    for (const v of storage.values()) expect(v).not.toContain("token-1");
  });
});

describe("request", () => {
  it("401 on the API triggers exactly one refresh and one retry", async () => {
    let tokenNo = 0;
    const { client, calls } = setup((url, init) => {
      if (url === "/api/auth/refresh") return json(tokenResponse(++tokenNo));
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === "Bearer token-2" ? json({ ok: true }) : apiError("UNAUTHENTICATED", 401);
    });
    await client.refresh(); // token-1, which the API rejects
    calls.length = 0;
    expect(await client.get("/api/me")).toEqual({ ok: true });
    expect(calls.map((c) => c.url)).toEqual(["/api/me", "/api/auth/refresh", "/api/me"]);
  });

  it("a second 401 after refresh surfaces the error and does not sign out", async () => {
    const { client } = setup((url) => (url === "/api/auth/refresh" ? json(tokenResponse(1)) : apiError("UNAUTHENTICATED", 401)));
    await client.refresh();
    await expect(client.get("/api/me")).rejects.toMatchObject({ status: 401 });
    expect(client.getState().status).toBe("authed");
  });

  it("refresh network error on a 401 gives a network error, not a logout", async () => {
    let first = true;
    const { client } = setup((url) => {
      if (url === "/api/auth/refresh") {
        if (first) {
          first = false;
          return json(tokenResponse(1));
        }
        throw new TypeError("offline");
      }
      return apiError("UNAUTHENTICATED", 401);
    });
    await client.refresh();
    const err = await client.get("/api/me").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).isNetwork).toBe(true);
    expect(client.getState().status).toBe("authed");
  });

  it("concurrent callers share a single refresh", async () => {
    let tokenNo = 0;
    const { client, calls } = setup(async (url, init) => {
      if (url === "/api/auth/refresh") {
        await new Promise((r) => setTimeout(r, 10));
        return json(tokenResponse(++tokenNo));
      }
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === "Bearer token-2" ? json({ ok: true }) : apiError("UNAUTHENTICATED", 401);
    });
    await client.refresh(); // token-1 is stale for the API
    calls.length = 0;
    const results = await Promise.all([client.get("/api/a"), client.get("/api/b"), client.get("/api/c")]);
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCalls(calls)).toBe(1);
  });

  it("cold start requests wait for one refresh when there is no token", async () => {
    const { client, calls } = setup((url) => (url === "/api/auth/refresh" ? json(tokenResponse(1)) : json({ ok: 1 })));
    await Promise.all([client.get("/api/a"), client.get("/api/b")]);
    expect(refreshCalls(calls)).toBe(1);
  });

  it("refreshes before a request when the token has expired (resume)", async () => {
    let n = 0;
    const { client, calls, advance } = setup((url) => (url === "/api/auth/refresh" ? json(tokenResponse(++n)) : json({ ok: 1 })));
    await client.refresh();
    advance(11 * 60 * 1000);
    expect(client.isTokenFresh()).toBe(false);
    await client.resume();
    expect(refreshCalls(calls)).toBe(2);
    expect(client.getToken()).toBe("token-2");
  });

  it("non-401 errors are parsed from the error envelope", async () => {
    const { client } = setup((url) => (url === "/api/auth/refresh" ? json(tokenResponse(1)) : apiError("TYPE_ARCHIVED", 409)));
    await expect(client.post("/api/expenses", {})).rejects.toMatchObject({ status: 409, code: "TYPE_ARCHIVED" });
  });
});

describe("error codes", () => {
  it("401 INVALID_CREDENTIALS never refreshes, retries or logs out", async () => {
    const { client, calls } = setup((url) =>
      url === "/api/auth/refresh" ? json(tokenResponse(1)) : apiError("INVALID_CREDENTIALS", 401),
    );
    await client.refresh();
    calls.length = 0;
    await expect(client.post("/api/auth/password", {})).rejects.toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
    expect(calls.map((c) => c.url)).toEqual(["/api/auth/password"]);
    expect(client.getState().status).toBe("authed");
  });

  it("403 from refresh is not a logout and is flagged", async () => {
    const { client, storage } = setup(() => apiError("FORBIDDEN", 403));
    storage.set("nomi.lastUser", JSON.stringify({ id: "u", username: "a" }));
    await client.bootstrap();
    expect(client.getState().status).toBe("authed");
    expect(client.getState().refreshForbidden).toBe(true);
  });

  it("login errors surface with their code", async () => {
    const { client } = setup(() => apiError("RATE_LIMITED", 429, { "Retry-After": "30" }));
    await expect(client.login("a", "b")).rejects.toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 30 });
  });
});

describe("locks", () => {
  it("uses navigator.locks-style manager when given", async () => {
    const names: string[] = [];
    const fetchFn = vi.fn(async () => json(tokenResponse(1)));
    const client = createAuthClient({
      fetchFn: fetchFn as unknown as typeof fetch,
      storage: null,
      locks: {
        request: async (name, cb) => {
          names.push(name);
          return cb();
        },
      },
    });
    await client.refresh();
    expect(names).toEqual(["nomi-refresh"]);
  });
});
