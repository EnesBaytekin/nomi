import { ErrorResponseSchema, LoginResponseSchema, SessionListResponseSchema } from "@nomi/shared";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { sessions } from "../src/db/schema.js";
import { eq } from "drizzle-orm";
import { PASSWORD, DAY, createAuthApp, ORIGIN } from "./auth-helpers.js";

const code = (res: { json(): unknown }) => ErrorResponseSchema.parse(res.json()).error.code;

describe("login, /me, logout", () => {
  it("logs in, sets a hardened cookie, serves /api/me and logs out", async () => {
    const { login, get, addUser, post } = await createAuthApp();
    await addUser("Alice");
    const { res, cookie, token } = await login("alice");
    expect(res.statusCode).toBe(200);
    const body = LoginResponseSchema.parse(res.json());
    expect(body.expiresIn).toBe(600);
    expect(body.user.username).toBe("Alice");
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toMatch(/^__Secure-nomi_rt=/);
    for (const attr of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/api/auth", "Max-Age=604800"]) expect(setCookie).toContain(attr);
    expect((await get("/api/me", token)).json().user.id).toBe(body.user.id);

    expect((await post("/api/auth/logout", { cookie })).statusCode).toBe(204);
    expect((await get("/api/me", token)).statusCode).toBe(401);
  });

  it("wrong password and unknown user are indistinguishable", async () => {
    const { login, addUser } = await createAuthApp();
    await addUser("alice");
    const a = await login("alice", "wrong password!!");
    const b = await login("nobody", "wrong password!!");
    expect(a.res.statusCode).toBe(401);
    expect(b.res.statusCode).toBe(401);
    expect(a.res.json().error).toEqual({ ...b.res.json().error, requestId: a.res.json().error.requestId });
    expect(code(a.res)).toBe("INVALID_CREDENTIALS");
  });

  it("PATCH /api/me changes the timezone", async () => {
    const { login, app, addUser } = await createAuthApp();
    await addUser("alice");
    const { token } = await login("alice");
    const res = await app.inject({ method: "PATCH", url: "/api/me", headers: { authorization: `Bearer ${token}` }, payload: { timezone: "Europe/Berlin" } });
    expect(res.json().user.timezone).toBe("Europe/Berlin");
    const bad = await app.inject({ method: "PATCH", url: "/api/me", headers: { authorization: `Bearer ${token}` }, payload: {} });
    expect(bad.statusCode).toBe(400);
  });

  it("a disabled user cannot log in, refresh or use access tokens", async () => {
    const { login, refresh, get, addUser, db } = await createAuthApp();
    const user = await addUser("alice");
    const first = await login("alice");
    db.sqlite.prepare("UPDATE users SET disabled_at = 1 WHERE id = ?").run(user.id);
    expect((await get("/api/me", first.token)).statusCode).toBe(401);
    expect((await refresh(first.cookie)).res.statusCode).toBe(401);
    const again = await login("alice");
    expect(again.res.statusCode).toBe(403);
    expect(code(again.res)).toBe("USER_DISABLED");
    // a wrong password on a disabled account does not reveal that it is disabled
    expect(code((await login("alice", "wrong password!!")).res)).toBe("INVALID_CREDENTIALS");
  });
});

describe("refresh generations", () => {
  it("parallel refreshes with the same cookie return the same token", async () => {
    const { login, refresh, addUser } = await createAuthApp();
    await addUser("alice");
    const { cookie } = await login("alice");
    const [a, b, c] = await Promise.all([refresh(cookie), refresh(cookie), refresh(cookie)]);
    expect([a.res.statusCode, b.res.statusCode, c.res.statusCode]).toEqual([200, 200, 200]);
    expect(a.cookie).toBeDefined();
    expect(b.cookie).toBe(a.cookie);
    expect(c.cookie).toBe(a.cookie);
    expect(a.cookie).not.toBe(cookie);
  });

  it("a lost response retried 3 days later still works", async () => {
    const { login, refresh, clock, addUser, get } = await createAuthApp();
    await addUser("alice");
    const { cookie } = await login("alice");
    await refresh(cookie); // response "lost": client keeps the old cookie
    clock.advance(3 * DAY);
    const retry = await refresh(cookie);
    expect(retry.res.statusCode).toBe(200);
    expect((await get("/api/me", retry.token)).statusCode).toBe(200);
    // expiry was pushed out from the retry time
    clock.advance(6 * DAY);
    expect((await refresh(retry.cookie)).res.statusCode).toBe(200);
  });

  it("opening every 6 days keeps the session alive for months", async () => {
    const { login, refresh, clock, addUser, get } = await createAuthApp();
    await addUser("alice");
    let { cookie } = await login("alice");
    for (let i = 0; i < 40; i++) {
      clock.advance(6 * DAY);
      const r = await refresh(cookie);
      expect(r.res.statusCode, `iteration ${i}`).toBe(200);
      cookie = r.cookie!;
      expect((await get("/api/me", r.token)).statusCode).toBe(200);
    }
  });

  it("expires after 7 idle days", async () => {
    const { login, refresh, clock, addUser, get } = await createAuthApp();
    await addUser("alice");
    const { cookie, token } = await login("alice");
    clock.advance(7 * DAY - 1);
    const ok = await refresh(cookie);
    expect(ok.res.statusCode).toBe(200);
    clock.advance(7 * DAY);
    const dead = await refresh(ok.cookie);
    expect(dead.res.statusCode).toBe(401);
    expect(String(dead.res.headers["set-cookie"])).toContain("Max-Age=0");
    expect((await get("/api/me", token)).statusCode).toBe(401);
  });

  it("an old token after the current generation was confirmed is reuse and revokes the session", async () => {
    const { login, refresh, clock, addUser, get } = await createAuthApp();
    await addUser("alice");
    const first = await login("alice");
    const second = await refresh(first.cookie); // gen 2, not yet confirmed
    // within the unconfirmed window the old token is still tolerated
    expect((await refresh(first.cookie)).res.statusCode).toBe(200);
    expect((await get("/api/me", second.token)).statusCode).toBe(200); // confirms gen 2
    clock.advance(30_000); // still inside the 60 s grace
    expect((await refresh(first.cookie)).res.statusCode).toBe(200);
    clock.advance(31_000);
    const reuse = await refresh(first.cookie);
    expect(reuse.res.statusCode).toBe(401);
    // the whole session is dead, including the legitimate newest token and access token
    expect((await refresh(second.cookie)).res.statusCode).toBe(401);
    expect((await get("/api/me", second.token)).statusCode).toBe(401);
  });

  it("a token two generations old is reuse", async () => {
    const { login, refresh, addUser } = await createAuthApp();
    await addUser("alice");
    const first = await login("alice");
    const second = await refresh(first.cookie);
    const third = await refresh(second.cookie);
    expect((await refresh(first.cookie)).res.statusCode).toBe(401);
    expect((await refresh(third.cookie)).res.statusCode).toBe(401);
  });

  it("rejects missing, malformed and tampered refresh tokens without touching the session", async () => {
    const { login, refresh, addUser } = await createAuthApp();
    await addUser("alice");
    const { cookie } = await login("alice");
    expect((await refresh(undefined)).res.statusCode).toBe(401);
    expect((await refresh("garbage")).res.statusCode).toBe(401);
    const [sid, gen, mac] = cookie.split(".");
    const flipped = `${sid}.${gen}.${mac!.slice(0, -1)}${mac!.endsWith("A") ? "B" : "A"}`;
    expect((await refresh(flipped)).res.statusCode).toBe(401);
    expect((await refresh(`${sid}.${Number(gen) + 1}.${mac}`)).res.statusCode).toBe(401);
    expect((await refresh(cookie)).res.statusCode).toBe(200); // the real one still works
  });
});

describe("access tokens", () => {
  it("rejects tampered, foreign-algorithm, unsigned and expired tokens", async () => {
    const { login, get, addUser, clock, config } = await createAuthApp();
    await addUser("alice");
    const { token } = await login("alice");
    const [h, p, s] = token.split(".");
    expect((await get("/api/me", `${h}.${p}.${s!.slice(0, -2)}xx`)).statusCode).toBe(401);
    const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
    const forged = Buffer.from(JSON.stringify({ ...payload, sub: "someone-else" })).toString("base64url");
    expect((await get("/api/me", `${h}.${forged}.${s}`)).statusCode).toBe(401);
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${p}.`;
    expect((await get("/api/me", none)).statusCode).toBe(401);
    const hs512 = await new SignJWT({ sid: payload.sid, gen: payload.gen })
      .setProtectedHeader({ alg: "HS512" })
      .setSubject(payload.sub)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(new TextEncoder().encode(config.jwtSecret));
    expect((await get("/api/me", hs512)).statusCode).toBe(401);
    expect((await get("/api/me", token)).statusCode).toBe(200);
    clock.advance(601_000);
    expect((await get("/api/me", token)).statusCode).toBe(401);
  });

  it("revocation takes effect immediately", async () => {
    const { login, get, addUser, db } = await createAuthApp();
    await addUser("alice");
    const { token } = await login("alice");
    expect((await get("/api/me", token)).statusCode).toBe(200);
    db.db.update(sessions).set({ revokedAt: 1 }).run();
    expect((await get("/api/me", token)).statusCode).toBe(401);
  });
});

describe("Origin check", () => {
  it("rejects wrong, null and missing Origin on state-changing auth routes", async () => {
    const { post, addUser } = await createAuthApp({ config: { env: "production", publicOrigin: "https://nomi.example.com" } });
    await addUser("alice");
    const body = { username: "alice", password: PASSWORD };
    for (const origin of ["https://evil.example", "null", "https://nomi.example.com.evil.io", "http://nomi.example.com", "https://nomi.example.com/"]) {
      const res = await post("/api/auth/login", { body, origin });
      expect(res.statusCode, origin).toBe(403);
      expect(code(res)).toBe("FORBIDDEN");
    }
    expect((await post("/api/auth/login", { body, origin: null })).statusCode).toBe(403);
    expect((await post("/api/auth/refresh", { origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await post("/api/auth/login", { body, origin: "https://nomi.example.com" })).statusCode).toBe(200);
    // production does not accept dev aliases
    expect((await post("/api/auth/login", { body, origin: "http://localhost:5173" })).statusCode).toBe(403);
  });

  it("accepts the documented dev setup (Vite on localhost:5173) and its loopback aliases outside production", async () => {
    const { post, addUser } = await createAuthApp({ config: { env: "development", publicOrigin: ORIGIN } });
    await addUser("alice");
    const body = { username: "alice", password: PASSWORD };
    expect((await post("/api/auth/login", { body, origin: "http://localhost:5173" })).statusCode).toBe(200);
    expect((await post("/api/auth/login", { body, origin: "http://127.0.0.1:5173" })).statusCode).toBe(200);
    expect((await post("/api/auth/login", { body, origin: "http://localhost:3000" })).statusCode).toBe(403);
    expect((await post("/api/auth/login", { body, origin: "http://evil.example:5173" })).statusCode).toBe(403);
  });

  it("does not apply to bearer-authenticated /api/me", async () => {
    const { login, get, addUser } = await createAuthApp();
    await addUser("alice");
    const { token } = await login("alice");
    expect((await get("/api/me", token)).statusCode).toBe(200);
  });
});

describe("password change and sessions", () => {
  it("revokes other sessions but not the current one", async () => {
    const { login, refresh, get, post, addUser } = await createAuthApp();
    await addUser("alice");
    const a = await login("alice");
    const b = await login("alice");
    const res = await post("/api/auth/password", { token: a.token, body: { currentPassword: PASSWORD, newPassword: "another long password" } });
    expect(res.statusCode).toBe(204);
    expect((await get("/api/me", a.token)).statusCode).toBe(200);
    expect((await refresh(a.cookie)).res.statusCode).toBe(200);
    expect((await get("/api/me", b.token)).statusCode).toBe(401);
    expect((await refresh(b.cookie)).res.statusCode).toBe(401);
    expect((await login("alice")).res.statusCode).toBe(401);
    expect((await login("alice", "another long password")).res.statusCode).toBe(200);
  });

  it("rejects a wrong current password (401) and a short new one (422)", async () => {
    const { login, post, addUser } = await createAuthApp();
    await addUser("alice");
    const { token } = await login("alice");
    const wrong = await post("/api/auth/password", { token, body: { currentPassword: "nope nope nope", newPassword: "another long password" } });
    expect(wrong.statusCode).toBe(401);
    expect(code(wrong)).toBe("INVALID_CREDENTIALS");
    const weak = await post("/api/auth/password", { token, body: { currentPassword: PASSWORD, newPassword: "short" } });
    expect(weak.statusCode).toBe(422);
    expect(code(weak)).toBe("WEAK_PASSWORD");
  });

  it("lists active sessions and revokes one; other users' sessions are 404", async () => {
    const { login, get, app, addUser, db } = await createAuthApp();
    await addUser("alice");
    await addUser("bob");
    const a1 = await login("alice");
    const a2 = await login("alice");
    const bob = await login("bob");
    const list = SessionListResponseSchema.parse((await get("/api/auth/sessions", a1.token)).json());
    expect(list.sessions).toHaveLength(2);
    expect(list.sessions.filter((s) => s.current)).toHaveLength(1);
    const bobSession = db.db.select().from(sessions).where(eq(sessions.userId, (await get("/api/me", bob.token)).json().user.id)).get()!;
    const del = (id: string, token: string) => app.inject({ method: "DELETE", url: `/api/auth/sessions/${id}`, headers: { authorization: `Bearer ${token}`, origin: ORIGIN } });
    const cross = await del(bobSession.id, a1.token);
    expect(cross.statusCode).toBe(404);
    expect(code(cross)).toBe("NOT_FOUND");
    expect((await get("/api/me", bob.token)).statusCode).toBe(200);
    expect((await del(crypto.randomUUID(), a1.token)).statusCode).toBe(404);
    const other = list.sessions.find((s) => !s.current)!;
    expect((await del(other.id, a1.token)).statusCode).toBe(204);
    expect((await get("/api/me", a2.token)).statusCode).toBe(401);
    expect((await del(other.id, a1.token)).statusCode).toBe(404);
  });
});

describe("login rate limiting", () => {
  it("backs off per username with Retry-After, identically for unknown usernames", async () => {
    const { login, clock, addUser } = await createAuthApp();
    await addUser("alice");
    for (const name of ["alice", "ghost"]) {
      for (let i = 0; i < 5; i++) expect((await login(name, "wrong password!!", `203.0.113.${i + 1}`)).res.statusCode).toBe(401);
      const sixth = await login(name, "wrong password!!", "203.0.113.50");
      expect(sixth.res.statusCode).toBe(401); // admitted, sets the delay
      const blocked = await login(name, PASSWORD, "203.0.113.51");
      expect(blocked.res.statusCode, name).toBe(429);
      expect(code(blocked.res)).toBe("RATE_LIMITED");
      expect(blocked.res.headers["retry-after"]).toBe("1");
      clock.advance(1000);
    }
  });

  it("blocked attempts do not extend the block and the delay is capped, so the owner is never locked out for long", async () => {
    const { login, clock, addUser } = await createAuthApp();
    await addUser("alice");
    for (let i = 0; i < 12; i++) await login("alice", "wrong password!!", `203.0.113.${i + 1}`);
    const blocked = await login("alice", PASSWORD, "203.0.113.99");
    expect(Number(blocked.res.headers["retry-after"])).toBeLessThanOrEqual(30);
    for (let i = 0; i < 50; i++) await login("alice", "wrong password!!", "203.0.113.99"); // flood while blocked
    clock.advance(30_000);
    expect((await login("alice", PASSWORD, "192.0.2.10")).res.statusCode).toBe(200);
  });

  it("an attacker hammering the username does not lock out the owner's known network", async () => {
    const { login, addUser } = await createAuthApp();
    await addUser("alice");
    expect((await login("alice", PASSWORD, "192.0.2.10")).res.statusCode).toBe(200);
    for (let i = 0; i < 20; i++) await login("alice", "wrong password!!", `203.0.113.${i + 1}`);
    expect((await login("alice", PASSWORD, "203.0.113.200")).res.statusCode).toBe(429); // unknown network waits
    expect((await login("alice", PASSWORD, "192.0.2.10")).res.statusCode).toBe(200); // owner is fine
  });

  it("backs off per IP across usernames and recovers with time", async () => {
    const { login, clock, addUser } = await createAuthApp();
    await addUser("alice");
    for (let i = 0; i < 11; i++) await login(`user${i}`, "wrong password!!", "203.0.113.5");
    const blocked = await login("alice", PASSWORD, "203.0.113.5");
    expect(blocked.res.statusCode).toBe(429);
    expect(blocked.res.headers["retry-after"]).toBe("1");
    expect((await login("alice", PASSWORD, "203.0.113.6")).res.statusCode).toBe(200); // other IPs unaffected
    clock.advance(1000);
    expect((await login("alice", PASSWORD, "203.0.113.5")).res.statusCode).toBe(200);
  });
});

describe("client IP and TRUSTED_PROXY_HOPS", () => {
  const ipOf = async (hops: number, xff: string | undefined) => {
    const t = await createAuthApp({ config: { trustedProxyHops: hops } });
    t.app.get("/api/_t/ip", async (req) => ({ ip: req.ip }));
    const res = await t.app.inject({ url: "/api/_t/ip", remoteAddress: "10.0.0.2", headers: xff ? { "x-forwarded-for": xff } : {} });
    return res.json().ip as string;
  };

  it("hops=0 ignores X-Forwarded-For entirely", async () => {
    expect(await ipOf(0, "1.2.3.4")).toBe("10.0.0.2");
  });

  it("hops=1 takes the entry appended by our proxy; a spoofed leading entry changes nothing", async () => {
    expect(await ipOf(1, "198.51.100.9")).toBe("198.51.100.9");
    expect(await ipOf(1, "6.6.6.6, 198.51.100.9")).toBe("198.51.100.9");
    expect(await ipOf(1, "1.1.1.1, 2.2.2.2, 3.3.3.3, 198.51.100.9")).toBe("198.51.100.9");
    expect(await ipOf(1, undefined)).toBe("10.0.0.2");
  });

  it("rate limits cannot be bypassed by rotating a spoofed leading X-Forwarded-For entry", async () => {
    const { post } = await createAuthApp({ config: { trustedProxyHops: 1 } });
    let last = 0;
    for (let i = 0; i < 13; i++) {
      const res = await post("/api/auth/login", {
        body: { username: `user${i}`, password: "wrong password!!" },
        ip: "10.0.0.2",
        headers: { "x-forwarded-for": `9.9.9.${i}, 198.51.100.9` },
      });
      last = res.statusCode;
    }
    expect(last).toBe(429);
  });
});
