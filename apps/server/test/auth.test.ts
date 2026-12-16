import { ErrorResponseSchema, LoginResponseSchema, SessionListResponseSchema } from "@nomi/shared";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { sessions } from "../src/db/schema.js";
import { eq } from "drizzle-orm";
import { PASSWORD, DAY, createAuthApp, ORIGIN, HTTPS_COOKIE, HTTP_COOKIE } from "./auth-helpers.js";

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
    expect(setCookie).toMatch(/^nomi_rt=/);
    for (const attr of ["HttpOnly", "SameSite=Strict", "Path=/api/auth", "Max-Age=604800"]) expect(setCookie).toContain(attr);
    expect(setCookie).not.toContain("Secure");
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
    // Change the first character: the last one carries unused base64 bits, so changing it can decode to the same MAC.
    const flipped = `${sid}.${gen}.${mac!.startsWith("A") ? "B" : "A"}${mac!.slice(1)}`;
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
    expect((await get("/api/me", `${h}.${p}.${s!.startsWith("A") ? "B" : "A"}${s!.slice(1)}`)).statusCode).toBe(401);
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
  const creds = { username: "alice", password: PASSWORD };
  const sameOriginCases: [string, string][] = [
    ["http://192.168.1.20:3000", "192.168.1.20:3000"],
    ["http://100.101.102.103:3000", "100.101.102.103:3000"],
    ["https://nomi.example.com", "nomi.example.com"],
    ["https://NOMI.example.com", "nomi.example.com"],
    ["https://nomi.example.com:443", "nomi.example.com"],
    ["https://nomi.example.com", "NOMI.example.com:443"],
    ["http://localhost:5173", "localhost:5173"],
    ["http://127.0.0.1:5173", "127.0.0.1:5173"],
    ["http://[::1]:5173", "[::1]:5173"],
    ["http://nomi.example.com:80", "nomi.example.com"],
  ];

  it.each(sameOriginCases)("accepts Origin %s with Host %s", async (origin, host) => {
    const { post, addUser } = await createAuthApp();
    await addUser("alice");
    expect((await post("/api/auth/login", { body: creds, origin, headers: { host } })).statusCode).toBe(200);
  });

  it("accepts https Origin when TLS ended at the tunnel (Host only, scheme not compared)", async () => {
    const { post, addUser } = await createAuthApp({ config: { env: "production" } });
    await addUser("alice");
    const res = await post("/api/auth/login", { body: creds, origin: "https://nomi.example.com", headers: { "x-forwarded-proto": "http" } });
    expect(res.statusCode).toBe(200);
  });

  it("rejects cross-site, null, malformed, other port, other scheme garbage and X-Forwarded-Host spoofing", async () => {
    const { post, addUser } = await createAuthApp({ config: { env: "production" } });
    await addUser("alice");
    const host = "nomi.example.com";
    const bad: [string, Record<string, string>][] = [
      ["https://evil.example", { host }],
      ["null", { host }],
      ["https://nomi.example.com.evil.io", { host }],
      ["https://nomi.example.com:8443", { host }],
      ["http://nomi.example.com:3000", { host }],
      ["https://nomi.example.com/", { host }],
      ["https://nomi.example.com/path", { host }],
      ["https://user@nomi.example.com", { host }],
      ["not a url", { host }],
      ["", { host }],
      ["ftp://nomi.example.com", { host }],
      ["chrome-extension://nomi.example.com", { host }],
      ["file://nomi.example.com", { host }],
      ["https://evil.example", { host, "x-forwarded-host": "evil.example" }],
      ["https://evil.example", { host: "nomi.example.com", "x-forwarded-host": "evil.example", forwarded: "host=evil.example" }],
    ];
    for (const [origin, headers] of bad) {
      const res = await post("/api/auth/login", { body: creds, origin, headers });
      expect(res.statusCode, origin).toBe(403);
      expect(code(res)).toBe("FORBIDDEN");
    }
    // Host spoofing via X-Forwarded-Host must not let a mismatching Origin through even when it matches that header.
    const spoof = await post("/api/auth/login", { body: creds, origin: "https://evil.example", headers: { host, "x-forwarded-host": "evil.example" } });
    expect(spoof.statusCode).toBe(403);
    expect((await post("/api/auth/refresh", { origin: "https://evil.example", headers: { host } })).statusCode).toBe(403);
    expect((await post("/api/auth/login", { body: creds, origin: null })).statusCode).toBe(403);
    expect((await post("/api/auth/logout", { origin: null })).statusCode).toBe(403);
  });

  it("allows a missing Origin only on GET and HEAD", async () => {
    const { app, login, addUser } = await createAuthApp();
    await addUser("alice");
    const { token } = await login("alice");
    const headers = { authorization: `Bearer ${token}` };
    expect((await app.inject({ method: "GET", url: "/api/auth/sessions", headers })).statusCode).toBe(200);
    expect((await app.inject({ method: "HEAD", url: "/api/auth/sessions", headers })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/api/auth/sessions/${crypto.randomUUID()}`, headers })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/auth/sessions", headers: { ...headers, origin: "https://evil.example" } })).statusCode).toBe(403);
  });

  it("PUBLIC_ORIGIN is one extra exact origin (proxy that rewrites Host)", async () => {
    const { post, addUser } = await createAuthApp({ config: { publicOrigin: "https://nomi.example.com" } });
    await addUser("alice");
    const rewritten = { host: "127.0.0.1:3000" };
    expect((await post("/api/auth/login", { body: creds, origin: "https://nomi.example.com", headers: rewritten })).statusCode).toBe(200);
    for (const origin of ["http://nomi.example.com", "https://nomi.example.com:8443", "https://evil.example", "https://nomi.example.com.evil.io"]) {
      expect((await post("/api/auth/login", { body: creds, origin, headers: rewritten })).statusCode, origin).toBe(403);
    }
    // same-origin still works as well
    expect((await post("/api/auth/login", { body: creds, origin: "http://192.168.1.20:3000" })).statusCode).toBe(200);
  });

  it("works for the dev setup: Vite keeps the browser Host for any loopback spelling", async () => {
    const { post, addUser } = await createAuthApp({ config: { env: "development" } });
    await addUser("alice");
    for (const h of ["localhost:5173", "127.0.0.1:5173"]) {
      expect((await post("/api/auth/login", { body: creds, origin: `http://${h}`, headers: { host: h } })).statusCode).toBe(200);
    }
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
    const del = (id: string, token: string) => app.inject({ method: "DELETE", url: `/api/auth/sessions/${id}`, headers: { authorization: `Bearer ${token}`, origin: ORIGIN, host: new URL(ORIGIN).host } });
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

describe("refresh cookie variants", () => {
  const attrs = (h: unknown) => String(h).split(/;\s*/);

  it("https: __Secure-nomi_rt with Secure, HttpOnly, SameSite=Strict, Path=/api/auth, 7 days", async () => {
    const { post, addUser } = await createAuthApp();
    await addUser("alice");
    const res = await post("/api/auth/login", { body: { username: "alice", password: PASSWORD }, origin: "https://nomi.example.com" });
    expect(res.statusCode).toBe(200);
    const a = attrs(res.headers["set-cookie"]);
    expect(a[0]).toMatch(/^__Secure-nomi_rt=[^=]+/);
    expect(a.slice(1).sort()).toEqual(["HttpOnly", "Max-Age=604800", "Path=/api/auth", "SameSite=Strict", "Secure"]);
  });

  it("http: nomi_rt with the same attributes except Secure", async () => {
    const { post, addUser } = await createAuthApp();
    await addUser("alice");
    const res = await post("/api/auth/login", { body: { username: "alice", password: PASSWORD }, origin: "http://192.168.1.20:3000" });
    const a = attrs(res.headers["set-cookie"]);
    expect(a[0]).toMatch(/^nomi_rt=[^=]+/);
    expect(a.slice(1).sort()).toEqual(["HttpOnly", "Max-Age=604800", "Path=/api/auth", "SameSite=Strict"]);
  });

  it("reload over http: refresh with nomi_rt works and re-issues nomi_rt; logout ends the session", async () => {
    const { post, addUser, cookieValue, get } = await createAuthApp();
    await addUser("alice");
    const origin = "http://192.168.1.20:3000";
    const first = await post("/api/auth/login", { body: { username: "alice", password: PASSWORD }, origin });
    const r = await post("/api/auth/refresh", { origin, cookie: cookieValue(first)! });
    expect(r.statusCode).toBe(200);
    expect(r.cookies.map((c) => c.name)).toEqual([HTTP_COOKIE]);
    const out = await post("/api/auth/logout", { origin, cookie: cookieValue(r)! });
    expect(out.statusCode).toBe(204);
    expect(out.cookies[0]).toMatchObject({ name: HTTP_COOKIE, maxAge: 0 });
    expect(String(out.headers["set-cookie"])).not.toContain("Secure");
    expect((await post("/api/auth/refresh", { origin, cookie: cookieValue(r)! })).statusCode).toBe(401);
    expect((await get("/api/me", (r.json() as { accessToken: string }).accessToken)).statusCode).toBe(401);
  });

  it("an http-named cookie is ignored on https and the https-named one is ignored on http", async () => {
    const { post, addUser, cookieValue } = await createAuthApp();
    await addUser("alice");
    const httpLogin = await post("/api/auth/login", { body: { username: "alice", password: PASSWORD }, origin: "http://10.0.0.5:3000" });
    const httpsLogin = await post("/api/auth/login", { body: { username: "alice", password: PASSWORD }, origin: "https://nomi.example.com" });
    const httpTok = cookieValue(httpLogin)!;
    const httpsTok = cookieValue(httpsLogin)!;
    const https = { origin: "https://nomi.example.com" };
    const http = { origin: "http://10.0.0.5:3000" };
    // planted over http, replayed on https under either name
    expect((await post("/api/auth/refresh", { ...https, cookie: httpTok, cookieName: HTTP_COOKIE })).statusCode).toBe(401);
    expect((await post("/api/auth/refresh", { ...https, cookie: httpTok, cookieName: HTTPS_COOKIE })).statusCode).toBe(200);
    // https cookie under its own name sent to an http origin is not read
    expect((await post("/api/auth/refresh", { ...http, cookie: httpsTok, cookieName: HTTPS_COOKIE })).statusCode).toBe(401);
    // logout on https ignores the http cookie and does not revoke that session
    await post("/api/auth/logout", { ...https, cookie: httpTok, cookieName: HTTP_COOKIE });
    expect((await post("/api/auth/refresh", { ...http, cookie: httpTok })).statusCode).toBe(200);
  });

  it("failed refresh clears the variant of the request scheme", async () => {
    const { post } = await createAuthApp();
    const h = await post("/api/auth/refresh", { origin: "http://10.0.0.5:3000", cookie: "x.1.bad" });
    expect(h.statusCode).toBe(401);
    expect(h.cookies[0]).toMatchObject({ name: HTTP_COOKIE, maxAge: 0 });
    const s = await post("/api/auth/refresh", { origin: "https://nomi.example.com", cookie: "x.1.bad" });
    expect(s.cookies[0]).toMatchObject({ name: HTTPS_COOKIE, maxAge: 0, secure: true });
  });

  it("revoking the current session clears the cookie of its scheme", async () => {
    const { app, addUser, login, get } = await createAuthApp();
    await addUser("alice");
    const { token } = await login("alice");
    const sid = (await get("/api/auth/sessions", token)).json().sessions[0].id as string;
    for (const [origin, name] of [["https://nomi.example.com", HTTPS_COOKIE], ["http://10.0.0.5:3000", HTTP_COOKIE]] as const) {
      const l = await login("alice");
      const id = (await get("/api/auth/sessions", l.token)).json().sessions.find((x: { current: boolean }) => x.current).id as string;
      const del = await app.inject({
        method: "DELETE",
        url: `/api/auth/sessions/${id}`,
        headers: { authorization: `Bearer ${l.token}`, origin, host: new URL(origin).host },
      });
      expect(del.statusCode).toBe(204);
      expect(del.cookies[0]).toMatchObject({ name, maxAge: 0 });
    }
    expect(sid).toBeTruthy();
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
