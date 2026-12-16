import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/errors";
import { resetDbForTests } from "../src/lib/db";
import {
  changeType,
  claimNext,
  countUnsent,
  discardItem,
  enqueueCreate,
  listOutbox,
  undoExpense,
} from "../src/lib/outbox";
import { flushOutbox, isRetryable, type FlushClient } from "../src/lib/outboxFlush";
import { computeTodayTotal } from "../src/lib/todayTotal";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const T1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const create = (over: Partial<{ id: string; typeId: string; amountMinor: number }> = {}) => ({
  id: over.id ?? id(),
  typeId: over.typeId ?? T1,
  amountMinor: over.amountMinor ?? 4500,
  occurredAt: Date.now(),
});

/** In-memory server with the documented idempotency rules. */
class FakeServer implements FlushClient {
  rows = new Map<string, { typeId: string; amountMinor: number; occurredAt: number }>();
  requests: { method: string; path: string; id: string }[] = [];
  fail: ((m: string, expenseId: string, call: number) => ApiError | null) | null = null;
  archived = new Set<string>();
  calls = 0;

  private maybeFail(method: string, expenseId: string) {
    this.calls++;
    const err = this.fail?.(method, expenseId, this.calls);
    if (err) throw err;
  }
  async post(path: string, body?: unknown) {
    const b = body as { id: string; typeId: string; amountMinor: number; occurredAt: number };
    this.requests.push({ method: "POST", path, id: b.id });
    this.maybeFail("POST", b.id);
    if (this.archived.has(b.typeId)) throw new ApiError(409, "TYPE_ARCHIVED", "x");
    const ex = this.rows.get(b.id);
    if (ex && (ex.typeId !== b.typeId || ex.amountMinor !== b.amountMinor)) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "x");
    this.rows.set(b.id, { typeId: b.typeId, amountMinor: b.amountMinor, occurredAt: b.occurredAt });
    return {};
  }
  async delete(path: string) {
    const eid = path.split("/").pop()!;
    this.requests.push({ method: "DELETE", path, id: eid });
    this.maybeFail("DELETE", eid);
    if (!this.rows.delete(eid)) throw new ApiError(404, "NOT_FOUND", "x");
    return undefined;
  }
}

beforeEach(async () => {
  await resetDbForTests();
});

describe("outbox write and send", () => {
  it("is durable before any send and flushes in order", async () => {
    const server = new FakeServer();
    const a = create();
    const b = create();
    await enqueueCreate(U1, a);
    await enqueueCreate(U1, b);
    expect(await countUnsent(U1)).toBe(2);
    expect(server.requests).toHaveLength(0);
    const r = await flushOutbox(U1, server, null);
    expect(r.sent).toBe(2);
    expect(server.requests.map((x) => x.id)).toEqual([a.id, b.id]);
    expect(await countUnsent(U1)).toBe(0);
  });

  it("retryable failure stops the run, keeps order, then retries exactly once by UUID", async () => {
    const server = new FakeServer();
    const a = create();
    const b = create();
    await enqueueCreate(U1, a);
    await enqueueCreate(U1, b);
    server.fail = (_m, _id, call) => (call === 1 ? new ApiError(0, null, "offline") : null);
    const r1 = await flushOutbox(U1, server, null);
    expect(r1.blocked).toBe(true);
    expect(server.requests).toHaveLength(1); // b is not attempted before a
    expect((await listOutbox(U1)).map((i) => i.state)).toEqual(["pending", "pending"]);
    const r2 = await flushOutbox(U1, server, null);
    expect(r2.sent).toBe(2);
    expect(server.rows.size).toBe(2);
    expect(server.requests.filter((x) => x.id === a.id)).toHaveLength(2); // same UUID resent
  });

  it("response lost after the server stored the row does not duplicate it", async () => {
    const server = new FakeServer();
    const a = create();
    await enqueueCreate(U1, a);
    const realPost = server.post.bind(server);
    let first = true;
    server.post = async (p, body) => {
      const res = await realPost(p, body);
      if (first) {
        first = false;
        throw new ApiError(0, null, "connection reset");
      }
      return res;
    };
    await flushOutbox(U1, server, null);
    await flushOutbox(U1, server, null);
    expect(server.rows.size).toBe(1);
    expect(await countUnsent(U1)).toBe(0);
  });

  it("concurrent flushes send each item once", async () => {
    const server = new FakeServer();
    for (let i = 0; i < 3; i++) await enqueueCreate(U1, create());
    await Promise.all([flushOutbox(U1, server, null), flushOutbox(U1, server, null), flushOutbox(U1, server, null)]);
    expect(server.requests).toHaveLength(3);
  });

  it("classifies retryable vs permanent", () => {
    for (const s of [0, 500, 502, 503, 429, 401, 403, 408]) expect(isRetryable(new ApiError(s, null, ""))).toBe(true);
    for (const s of [400, 404, 409, 422]) expect(isRetryable(new ApiError(s, null, ""))).toBe(false);
    expect(isRetryable(new TypeError("x"))).toBe(true);
  });
});

describe("permanent failures", () => {
  it("are kept, shown as failed, and never block later items", async () => {
    const server = new FakeServer();
    server.archived.add(T2);
    const bad = create({ typeId: T2 });
    const good = create();
    await enqueueCreate(U1, bad);
    await enqueueCreate(U1, good);
    const r = await flushOutbox(U1, server, null);
    expect(r.failedPermanently).toBe(1);
    expect(r.sent).toBe(1);
    expect(server.rows.has(good.id)).toBe(true);
    const items = await listOutbox(U1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ expenseId: bad.id, state: "failed", error: { code: "TYPE_ARCHIVED" } });
    // not retried automatically
    await flushOutbox(U1, server, null);
    expect(server.requests.filter((x) => x.id === bad.id)).toHaveLength(1);
  });

  it("can be fixed by choosing another type", async () => {
    const server = new FakeServer();
    server.archived.add(T2);
    const bad = create({ typeId: T2 });
    await enqueueCreate(U1, bad);
    await flushOutbox(U1, server, null);
    const [item] = await listOutbox(U1);
    await changeType(item!.seq, T1);
    const r = await flushOutbox(U1, server, null);
    expect(r.sent).toBe(1);
    expect(server.rows.get(bad.id)?.typeId).toBe(T1);
  });

  it("can be discarded", async () => {
    const server = new FakeServer();
    server.archived.add(T2);
    await enqueueCreate(U1, create({ typeId: T2 }));
    await flushOutbox(U1, server, null);
    const [item] = await listOutbox(U1);
    await discardItem(item!.seq);
    expect(await countUnsent(U1)).toBe(0);
  });
});

describe("undo", () => {
  it("before any send attempt just removes the item", async () => {
    const server = new FakeServer();
    const a = create();
    await enqueueCreate(U1, a);
    expect(await undoExpense(U1, a.id)).toBe("removed");
    await flushOutbox(U1, server, null);
    expect(server.requests).toHaveLength(0);
  });

  it("after an attempted send queues a DELETE behind the create", async () => {
    const server = new FakeServer();
    const a = create();
    await enqueueCreate(U1, a);
    server.fail = (m) => (m === "POST" ? new ApiError(503, "SERVICE_UNAVAILABLE", "x") : null);
    await flushOutbox(U1, server, null); // attempted, still pending
    expect(await undoExpense(U1, a.id)).toBe("delete-queued");
    server.fail = null;
    await flushOutbox(U1, server, null);
    expect(server.requests.map((x) => x.method)).toEqual(["POST", "POST", "DELETE"]);
    expect(server.rows.size).toBe(0);
    expect(await countUnsent(U1)).toBe(0);
  });

  it("after the create succeeded queues a DELETE", async () => {
    const server = new FakeServer();
    const a = create();
    await enqueueCreate(U1, a);
    await flushOutbox(U1, server, null);
    expect(await undoExpense(U1, a.id)).toBe("delete-queued");
    await flushOutbox(U1, server, null);
    expect(server.rows.size).toBe(0);
  });

  it("a claim that wins the race makes undo queue a DELETE instead of removing", async () => {
    const a = create();
    await enqueueCreate(U1, a);
    const claimed = await claimNext(U1);
    expect(claimed?.attempted).toBe(true);
    expect(await undoExpense(U1, a.id)).toBe("delete-queued");
    expect((await listOutbox(U1)).map((i) => i.kind)).toEqual(["create", "delete"]);
  });

  it("a DELETE answered 404 counts as done", async () => {
    const server = new FakeServer();
    const a = create();
    await enqueueCreate(U1, a);
    await flushOutbox(U1, server, null);
    server.rows.clear();
    await undoExpense(U1, a.id);
    const r = await flushOutbox(U1, server, null);
    expect(r.deletedIds).toEqual([a.id]);
    expect(await countUnsent(U1)).toBe(0);
  });
});

describe("user separation", () => {
  it("only sends and lists the signed-in user's items", async () => {
    const server = new FakeServer();
    const mine = create();
    const theirs = create();
    await enqueueCreate(U1, mine);
    await enqueueCreate(U2, theirs);
    expect(await countUnsent(U1)).toBe(1);
    await flushOutbox(U1, server, null);
    expect(server.requests.map((x) => x.id)).toEqual([mine.id]);
    expect(await countUnsent(U2)).toBe(1); // survives, waits for its owner
    await flushOutbox(U2, server, null);
    expect(server.rows.has(theirs.id)).toBe(true);
  });

  it("undo never touches another user's item", async () => {
    const a = create();
    await enqueueCreate(U2, a);
    expect(await undoExpense(U1, a.id)).toBe("delete-queued");
    expect(await countUnsent(U2)).toBe(1);
  });
});

describe("today total", () => {
  const now = Date.parse("2026-12-16T09:00:00Z");
  const today = "2026-12-16";
  const mk = (over: object) =>
    ({ seq: 1, userId: U1, kind: "create", expenseId: "x", state: "pending", attempted: false, attempts: 0, createdAt: now, ...over }) as never;
  const payload = (pid: string, amountMinor: number, occurredAt = now) => ({ id: pid, typeId: T1, amountMinor, occurredAt });

  it("adds unsent items to the server value", () => {
    const t = computeTodayTotal([{ id: "s1", typeId: T1, amountMinor: 1000 }], [mk({ expenseId: "a", payload: payload("a", 500) })], today, "Europe/Istanbul");
    expect(t).toBe(1500);
  });
  it("does not double count an item already visible on the server", () => {
    const t = computeTodayTotal([{ id: "a", typeId: T1, amountMinor: 500 }], [mk({ expenseId: "a", payload: payload("a", 500) })], today, "Europe/Istanbul");
    expect(t).toBe(500);
  });
  it("excludes expenses with a queued delete", () => {
    const t = computeTodayTotal(
      [{ id: "a", typeId: T1, amountMinor: 500 }],
      [mk({ seq: 2, kind: "delete", expenseId: "a" }), mk({ expenseId: "b", payload: payload("b", 700) }), mk({ seq: 3, kind: "delete", expenseId: "b" })],
      today,
      "Europe/Istanbul",
    );
    expect(t).toBe(0);
  });
  it("ignores failed items and items of other days", () => {
    const t = computeTodayTotal(
      [],
      [
        mk({ expenseId: "a", state: "failed", payload: payload("a", 500) }),
        mk({ expenseId: "b", payload: payload("b", 700, now - 3 * 86_400_000) }),
      ],
      today,
      "Europe/Istanbul",
    );
    expect(t).toBe(0);
  });

  it("nets refunds against spending and ignores investment and income-kind types", () => {
    const kinds: Record<string, "spending" | "investment" | "income"> = { sp: "spending", inv: "investment", inc: "income" };
    const kindOf = (id: string) => kinds[id];
    const t = computeTodayTotal(
      [
        { id: "1", typeId: "sp", amountMinor: 10_000 },
        { id: "2", typeId: "sp", amountMinor: 3_000, direction: "income" },
        { id: "3", typeId: "inv", amountMinor: 50_000 },
        { id: "4", typeId: "inc", amountMinor: 90_000, direction: "income" },
      ],
      [
        mk({ expenseId: "u1", payload: { ...payload("u1", 500), typeId: "sp" } }),
        mk({ expenseId: "u2", payload: { ...payload("u2", 200), typeId: "sp", direction: "income" } }),
        mk({ expenseId: "u3", payload: { ...payload("u3", 9_000), typeId: "inv" } }),
      ],
      today,
      "Europe/Istanbul",
      kindOf,
    );
    expect(t).toBe(10_000 - 3_000 + 500 - 200);
  });
  it("can go negative when refunds exceed spending, and treats a missing direction as expense", () => {
    const sp = () => "spending" as const;
    expect(computeTodayTotal([{ id: "1", typeId: T1, amountMinor: 700, direction: "income" }], [], today, "Europe/Istanbul", sp)).toBe(-700);
    expect(computeTodayTotal([{ id: "1", typeId: T1, amountMinor: 700 }], [mk({ expenseId: "o", payload: payload("o", 100) })], today, "Europe/Istanbul", sp)).toBe(800);
  });
});
