import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthClient } from "../src/lib/auth";
import { resetDbForTests } from "../src/lib/db";
import { WrongUserError } from "../src/lib/errors";
import { enqueueCreate, listOutbox, undoExpense } from "../src/lib/outbox";
import { flushOutbox } from "../src/lib/outboxFlush";
import { apiError, json, tokenResponse, USER } from "./helpers";

const USER_B = { ...USER, id: "22222222-2222-4222-8222-222222222222", username: "burak" };
const TYPE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
let n = 0;
const eid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

function setup(handler: (url: string, init: RequestInit, calls: number) => Response | Promise<Response>) {
  const calls: { url: string; auth: string | undefined; method: string }[] = [];
  const fetchFn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      auth: (init?.headers as Record<string, string> | undefined)?.Authorization,
    });
    return handler(String(url), init ?? {}, calls.length);
  });
  let t = 1_000_000;
  const client = createAuthClient({
    fetchFn: fetchFn as unknown as typeof fetch,
    now: () => t,
    locks: null,
    storage: null,
  });
  return { client, calls, advance: (ms: number) => (t += ms) };
}

beforeEach(async () => {
  await resetDbForTests();
});

describe("requests bound to a user", () => {
  it("sends with the matching user's token", async () => {
    const { client, calls } = setup((url) => (url === "/api/auth/refresh" ? json(tokenResponse(1, USER)) : json({ ok: 1 })));
    await client.refresh();
    await client.post("/api/x", {}, { expectUserId: USER.id });
    expect(calls.at(-1)?.auth).toBe("Bearer token-1");
  });

  it("does not send when another user's token is already in memory", async () => {
    const { client, calls } = setup(() => json(tokenResponse(1, USER_B)));
    await client.refresh(); // another tab logged in as B
    const before = calls.length;
    await expect(client.delete("/api/expenses/x", { expectUserId: USER.id })).rejects.toBeInstanceOf(WrongUserError);
    expect(calls.length).toBe(before);
  });

  it("does not send when the refresh before the request switches to another user", async () => {
    const { client, calls } = setup((url) => (url === "/api/auth/refresh" ? json(tokenResponse(1, USER_B)) : json({})));
    await expect(client.post("/api/expenses", {}, { expectUserId: USER.id })).rejects.toBeInstanceOf(WrongUserError);
    expect(calls.filter((c) => c.url !== "/api/auth/refresh")).toHaveLength(0);
  });

  it("does not retry with another user's token after a 401 refresh switches accounts", async () => {
    let refreshes = 0;
    const { client, calls } = setup((url) => {
      if (url === "/api/auth/refresh") return json(tokenResponse(++refreshes, refreshes === 1 ? USER : USER_B));
      return apiError("UNAUTHENTICATED", 401); // A's token expired on the server
    });
    await client.refresh(); // A signed in
    await expect(client.delete("/api/expenses/x", { expectUserId: USER.id })).rejects.toBeInstanceOf(WrongUserError);
    const api = calls.filter((c) => c.url !== "/api/auth/refresh");
    expect(api).toHaveLength(1); // only the first attempt, with A's token
    expect(api[0]?.auth).toBe("Bearer token-1");
    expect(calls.some((c) => c.auth === "Bearer token-2")).toBe(false);
  });
});

describe("flushing while the account switches", () => {
  it("keeps A's items untouched and sends nothing with B's token", async () => {
    const { client, calls } = setup((url) => (url === "/api/auth/refresh" ? json(tokenResponse(1, USER_B)) : json({}, 201)));
    const a = eid();
    await enqueueCreate(USER.id, { id: a, typeId: TYPE, amountMinor: 100, occurredAt: Date.now() });
    await undoExpense(USER.id, a); // removed again (never attempted), then queue one fresh create
    const c = eid();
    await enqueueCreate(USER.id, { id: c, typeId: TYPE, amountMinor: 200, occurredAt: Date.now() });
    await client.refresh(); // B is now signed in
    const r = await flushOutbox(USER.id, client, null);
    expect(r.wrongUser).toBe(true);
    expect(r.sent).toBe(0);
    expect(calls.filter((x) => x.url.startsWith("/api/expenses"))).toHaveLength(0);
    const left = await listOutbox(USER.id);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ state: "pending", attempted: false, attempts: 0 });
  });

  it("a queued DELETE of A is not dropped as a 404 when B is signed in", async () => {
    const { client, calls } = setup((url) =>
      url === "/api/auth/refresh" ? json(tokenResponse(1, USER_B)) : apiError("NOT_FOUND", 404),
    );
    const id = eid();
    await enqueueCreate(USER.id, { id, typeId: TYPE, amountMinor: 100, occurredAt: Date.now() });
    // pretend the create was sent: claim it and mark it done by queueing a delete behind an attempted create
    const { claimNext } = await import("../src/lib/outbox");
    await claimNext(USER.id);
    await undoExpense(USER.id, id);
    await client.refresh();
    const r = await flushOutbox(USER.id, client, null);
    expect(r.wrongUser).toBe(true);
    expect(r.deletedIds).toEqual([]);
    expect(calls.filter((x) => x.method === "DELETE")).toHaveLength(0);
    expect(await listOutbox(USER.id)).toHaveLength(2);
  });

  it("mid-run: the second item is not sent once the account switched", async () => {
    let switched = false;
    const { client, calls } = setup((url) => {
      if (url === "/api/auth/refresh") return json(tokenResponse(switched ? 2 : 1, switched ? USER_B : USER));
      switched = true; // the first request completes, then another tab logs in as B
      return json({ id: eid(), typeId: TYPE, amountMinor: 1, direction: "expense", occurredAt: 1, localDate: "2026-01-01", note: null, createdAt: 1, updatedAt: 1 }, 201);
    });
    await enqueueCreate(USER.id, { id: eid(), typeId: TYPE, amountMinor: 100, occurredAt: Date.now() });
    await enqueueCreate(USER.id, { id: eid(), typeId: TYPE, amountMinor: 200, occurredAt: Date.now() });
    await client.refresh();
    // B takes over the token after the first send
    const origPost = client.post;
    let first = true;
    const wrapped = {
      post: async (path: string, body: unknown, opts: { expectUserId: string }) => {
        const out = await origPost(path, body, opts);
        if (first) {
          first = false;
          await client.refresh(); // account switch (token of B)
        }
        return out;
      },
      delete: client.delete,
    };
    const r = await flushOutbox(USER.id, wrapped as never, null);
    expect(r.sent).toBe(1);
    expect(r.wrongUser).toBe(true);
    expect(calls.filter((x) => x.url === "/api/expenses")).toHaveLength(1);
    expect(await listOutbox(USER.id)).toHaveLength(1);
  });
});

describe("releasing a claim after an earlier attempt", () => {
  it("still counts as attempted, so undo queues a DELETE instead of dropping the create", async () => {
    const { client } = setup((url) => (url === "/api/auth/refresh" ? json(tokenResponse(1, USER_B)) : json({}, 201)));
    const id = eid();
    await enqueueCreate(USER.id, { id, typeId: TYPE, amountMinor: 100, occurredAt: Date.now() });
    const { claimNext } = await import("../src/lib/outbox");
    await claimNext(USER.id); // the request went out, its response was lost
    await client.refresh();
    expect((await flushOutbox(USER.id, client, null)).wrongUser).toBe(true);
    expect((await listOutbox(USER.id))[0]).toMatchObject({ attempted: true, attempts: 1 });
    expect(await undoExpense(USER.id, id)).toBe("delete-queued");
  });
});
