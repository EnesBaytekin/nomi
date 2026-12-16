import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { expenses, expenseTypes, users } from "../src/db/schema.js";
import { seedUser } from "../src/db/seed.js";
import { createTestApp, headerAuthenticate, insertUser } from "./helpers.js";
import { eq } from "drizzle-orm";

const NOW = Date.UTC(2026, 0, 15, 12);

async function setup() {
  const t = await createTestApp({ authenticate: headerAuthenticate, now: NOW });
  insertUser(t.db, "alice");
  insertUser(t.db, "bob");
  seedUser(t.db.db, "alice");
  seedUser(t.db.db, "bob");
  const call = async (user: string, method: string, url: string, payload?: unknown) => {
    const res = await t.app.inject({ method: method as "GET", url, headers: { "x-test-user": user }, ...(payload !== undefined ? { payload: payload as object } : {}) });
    return { status: res.statusCode, body: res.body ? (res.json() as any) : null }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const types = async (user: string, archived = false) =>
    (await call(user, "GET", `/api/types?includeArchived=${archived}`)).body.types as { id: string; name: string; categoryId: string }[];
  const typeId = async (user: string, name: string) => (await types(user, true)).find((x) => x.name === name)!.id;
  const spend = (user: string, typeId: string, occurredAt: number, extra: object = {}) =>
    call(user, "POST", "/api/expenses", { id: randomUUID(), typeId, amountMinor: 1000, occurredAt, ...extra });
  return { ...t, call, types, typeId, spend };
}

describe("auth", () => {
  it("every endpoint requires auth", async () => {
    const { app } = await setup();
    const id = randomUUID();
    for (const [m, u] of [
      ["GET", "/api/categories"], ["POST", "/api/categories"], ["PATCH", `/api/categories/${id}`], ["DELETE", `/api/categories/${id}`],
      ["GET", "/api/types"], ["POST", "/api/types"], ["PATCH", `/api/types/${id}`], ["DELETE", `/api/types/${id}`],
      ["GET", "/api/expenses"], ["POST", "/api/expenses"], ["PATCH", `/api/expenses/${id}`], ["DELETE", `/api/expenses/${id}`],
      ["GET", "/api/incomes"], ["PUT", "/api/incomes/2026-01"],
    ] as const) {
      expect((await app.inject({ method: m, url: u })).statusCode, `${m} ${u}`).toBe(401);
    }
  });
});

describe("expenses create", () => {
  it("replays produce one row; conflicting replay is 409; archived-type replay is 200", async () => {
    const { call, typeId, db } = await setup();
    const yemek = await typeId("alice", "Yemek");
    const body = { id: randomUUID(), typeId: yemek, amountMinor: 4550, occurredAt: NOW, note: "" };
    const a = await call("alice", "POST", "/api/expenses", body);
    expect(a.status).toBe(201);
    expect(a.body.note).toBeNull();
    expect(a.body.createdAt).toBe(NOW);
    const b = await call("alice", "POST", "/api/expenses", { ...body, note: undefined });
    expect(b.status).toBe(200);
    expect(b.body).toEqual(a.body);
    expect(db.db.select().from(expenses).all()).toHaveLength(1);
    expect((await call("alice", "POST", "/api/expenses", { ...body, amountMinor: 1 })).status).toBe(409);
    expect((await call("alice", "POST", "/api/expenses", { ...body, amountMinor: 1 })).body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    // Archive (type is used -> archived); replay still 200, new create 409 TYPE_ARCHIVED.
    expect((await call("alice", "DELETE", `/api/types/${yemek}`)).body).toEqual({ result: "archived" });
    expect((await call("alice", "POST", "/api/expenses", body)).status).toBe(200);
    const fresh = await call("alice", "POST", "/api/expenses", { ...body, id: randomUUID() });
    expect(fresh.status).toBe(409);
    expect(fresh.body.error.code).toBe("TYPE_ARCHIVED");
    expect((await call("alice", "POST", "/api/expenses", { ...body, id: randomUUID(), typeId: randomUUID() })).status).toBe(404);
  });

  it("derives localDate in the user's timezone (Europe/Istanbul midnight edges)", async () => {
    const { call, typeId, db } = await setup();
    const y = await typeId("alice", "Yemek");
    // 2025-12-31T20:59:59.999Z = 23:59:59.999 +03 -> still the 31st; +1 ms -> Jan 1.
    const edge = Date.UTC(2025, 11, 31, 21);
    expect((await call("alice", "POST", "/api/expenses", { id: randomUUID(), typeId: y, amountMinor: 1, occurredAt: edge - 1 })).body.localDate).toBe("2025-12-31");
    const e2 = await call("alice", "POST", "/api/expenses", { id: randomUUID(), typeId: y, amountMinor: 1, occurredAt: edge });
    expect(e2.body.localDate).toBe("2026-01-01");
    // Patch recomputes; other timezone is honoured.
    db.db.update(users).set({ timezone: "America/New_York" }).where(eq(users.id, "alice")).run();
    const p = await call("alice", "PATCH", `/api/expenses/${e2.body.id}`, { occurredAt: edge - 1 });
    expect(p.body.localDate).toBe("2025-12-31");
    expect((await call("alice", "PATCH", `/api/expenses/${e2.body.id}`, { occurredAt: Date.UTC(2026, 0, 1, 4) })).body.localDate).toBe("2025-12-31");
    expect((await call("alice", "PATCH", `/api/expenses/${e2.body.id}`, { occurredAt: Date.UTC(2026, 0, 1, 5) })).body.localDate).toBe("2026-01-01");
  });

  it("validates input", async () => {
    const { call, typeId } = await setup();
    const y = await typeId("alice", "Yemek");
    expect((await call("alice", "POST", "/api/expenses", { id: "x", typeId: y, amountMinor: 1, occurredAt: 1 })).status).toBe(400);
    expect((await call("alice", "POST", "/api/expenses", { id: randomUUID(), typeId: y, amountMinor: 0, occurredAt: 1 })).status).toBe(400);
  });
});

describe("expenses update/delete", () => {
  it("edits on an archived own type work; moving to an archived type is 409", async () => {
    const { call, typeId, spend, clock } = await setup();
    const yemek = await typeId("alice", "Yemek");
    const abur = await typeId("alice", "Abur cubur");
    const e = (await spend("alice", yemek, NOW)).body;
    await call("alice", "DELETE", `/api/types/${yemek}`); // archived
    clock.advance(1000);
    const ok = await call("alice", "PATCH", `/api/expenses/${e.id}`, { amountMinor: 777, typeId: yemek, note: "hi" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ amountMinor: 777, note: "hi", updatedAt: NOW + 1000, createdAt: NOW });
    expect((await call("alice", "PATCH", `/api/expenses/${e.id}`, { note: null })).body.note).toBeNull();
    const e2 = (await spend("alice", abur, NOW)).body;
    const bad = await call("alice", "PATCH", `/api/expenses/${e2.id}`, { typeId: yemek });
    expect(bad.status).toBe(409);
    expect(bad.body.error.code).toBe("TYPE_ARCHIVED");
    expect((await call("alice", "PATCH", `/api/expenses/${e2.id}`, { typeId: randomUUID() })).status).toBe(404);
    expect((await call("alice", "PATCH", `/api/expenses/${e2.id}`, {})).status).toBe(400);
    expect((await call("alice", "DELETE", `/api/expenses/${e2.id}`)).status).toBe(204);
    expect((await call("alice", "DELETE", `/api/expenses/${e2.id}`)).status).toBe(404);
  });
});

describe("expenses list", () => {
  it("paginates stably over identical occurredAt and rejects bad cursors", async () => {
    const { call, typeId, spend } = await setup();
    const y = await typeId("alice", "Yemek");
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push((await spend("alice", y, NOW)).body.id);
    ids.push((await spend("alice", y, NOW + 5000)).body.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r = await call("alice", "GET", `/api/expenses?limit=3${cursor ? `&cursor=${cursor}` : ""}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.expenses.map((x: { id: string }) => x.id));
      cursor = r.body.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(8);
    expect(seen[0]).toBe(ids[7]);
    const tied = seen.slice(1);
    expect(tied).toEqual([...tied].sort().reverse());
    for (const bad of ["!!!", "abc", Buffer.from("1|x").toString("base64url")]) {
      const r = await call("alice", "GET", `/api/expenses?cursor=${bad}`);
      expect(r.status, bad).toBe(400);
      expect(r.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("filters by typeIds, categoryIds (either-match) and inclusive date range", async () => {
    const { call, typeId, types, spend } = await setup();
    const [yemek, abur, ulasim, altin] = await Promise.all(["Yemek", "Abur cubur", "Ulaşım", "Altın"].map((n) => typeId("alice", n)));
    const day = (d: number) => Date.UTC(2026, 0, d, 9);
    await spend("alice", yemek!, day(1));
    await spend("alice", abur!, day(2));
    await spend("alice", ulasim!, day(3));
    await spend("alice", altin!, day(4));
    const list = async (q: string) => (await call("alice", "GET", `/api/expenses?${q}`)).body.expenses as { typeId: string; localDate: string }[];
    expect((await list(`typeIds=${yemek},${ulasim}`)).map((e) => e.typeId).sort()).toEqual([yemek, ulasim].sort());
    const yeme = (await types("alice")).find((t) => t.id === yemek)!.categoryId;
    expect(await list(`categoryIds=${yeme}`)).toHaveLength(2);
    expect(await list(`categoryIds=${yeme}&typeIds=${altin}`)).toHaveLength(3);
    expect((await list("from=2026-01-02&to=2026-01-03")).map((e) => e.localDate).sort()).toEqual(["2026-01-02", "2026-01-03"]);
    expect(await list("from=2026-01-04")).toHaveLength(1);
    expect(await list(`typeIds=${randomUUID()}`)).toHaveLength(0);
    expect((await call("alice", "GET", "/api/expenses?from=2026-02-01&to=2026-01-01")).status).toBe(400);
  });
});

describe("catalog", () => {
  it("deletes unused types, archives used ones, atomically per call", async () => {
    const { call, typeId, spend, types } = await setup();
    const yemek = await typeId("alice", "Yemek");
    const abur = await typeId("alice", "Abur cubur");
    await spend("alice", yemek, NOW);
    expect((await call("alice", "DELETE", `/api/types/${abur}`)).body).toEqual({ result: "deleted" });
    expect((await call("alice", "DELETE", `/api/types/${yemek}`)).body).toEqual({ result: "archived" });
    expect((await call("alice", "DELETE", `/api/types/${yemek}`)).body).toEqual({ result: "archived" });
    expect((await types("alice")).map((t) => t.id)).not.toContain(yemek);
    const all = (await types("alice", true)).find((t) => t.id === yemek) as unknown as { archivedAt: number };
    expect(all.archivedAt).toBe(NOW);
    expect((await call("alice", "DELETE", `/api/types/${abur}`)).status).toBe(404);
    // un-archive
    const un = await call("alice", "PATCH", `/api/types/${yemek}`, { archived: false });
    expect(un.body.archivedAt).toBeNull();
  });

  it("moves a type to another category and regroups", async () => {
    const { call, typeId } = await setup();
    const cats = (await call("alice", "GET", "/api/categories")).body.categories as { id: string; name: string }[];
    const dijital = cats.find((c) => c.name === "Dijital")!;
    const yemek = await typeId("alice", "Yemek");
    const r = await call("alice", "PATCH", `/api/types/${yemek}`, { categoryId: dijital.id });
    expect(r.body.categoryId).toBe(dijital.id);
    expect((await call("alice", "PATCH", `/api/types/${yemek}`, { categoryId: randomUUID() })).status).toBe(404);
  });

  it("category delete only when empty (archived types count); names conflict with 409", async () => {
    const { call, typeId } = await setup();
    const c = await call("alice", "POST", "/api/categories", { name: "Yeni", color: "#112233", kind: "spending" });
    expect(c.status).toBe(201);
    expect(c.body.sortOrder).toBe(6);
    expect((await call("alice", "POST", "/api/categories", { name: "Yeni", color: "#112233", kind: "spending" })).status).toBe(409);
    const t = await call("alice", "POST", "/api/types", { categoryId: c.body.id, name: "Tip", icon: "x" });
    expect(t.status).toBe(201);
    expect(t.body.sortOrder).toBe(13);
    expect((await call("alice", "POST", "/api/types", { categoryId: c.body.id, name: "Tip", icon: "x" })).body.error.code).toBe("CONFLICT");
    expect((await call("alice", "POST", "/api/types", { categoryId: randomUUID(), name: "Z", icon: "x" })).status).toBe(404);
    expect((await call("alice", "PATCH", `/api/types/${t.body.id}`, { name: "Yemek" })).status).toBe(409);
    expect((await call("alice", "PATCH", `/api/categories/${c.body.id}`, { name: "Yatırım" })).status).toBe(409);
    expect((await call("alice", "PATCH", `/api/categories/${c.body.id}`, { name: "Yeni2", sortOrder: 0 })).body).toMatchObject({ name: "Yeni2", sortOrder: 0 });
    await call("alice", "PATCH", `/api/types/${t.body.id}`, { archived: true });
    const blocked = await call("alice", "DELETE", `/api/categories/${c.body.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("CATEGORY_NOT_EMPTY");
    expect((await call("alice", "DELETE", `/api/types/${t.body.id}`)).body.result).toBe("deleted");
    expect((await call("alice", "DELETE", `/api/categories/${c.body.id}`)).status).toBe(204);
    void typeId;
  });

  it("same names are fine for different users", async () => {
    const { call } = await setup();
    expect((await call("alice", "POST", "/api/categories", { name: "Ortak", color: "#112233", kind: "spending" })).status).toBe(201);
    expect((await call("bob", "POST", "/api/categories", { name: "Ortak", color: "#112233", kind: "spending" })).status).toBe(201);
  });
});

describe("incomes", () => {
  it("upserts idempotently and lists ascending", async () => {
    const { call } = await setup();
    expect((await call("alice", "PUT", "/api/incomes/2026-02", { amountMinor: 5 })).body).toEqual({ month: "2026-02", amountMinor: 5 });
    await call("alice", "PUT", "/api/incomes/2026-01", { amountMinor: 100 });
    await call("alice", "PUT", "/api/incomes/2026-02", { amountMinor: 0 });
    await call("alice", "PUT", "/api/incomes/2026-02", { amountMinor: 0 });
    expect((await call("alice", "GET", "/api/incomes")).body.incomes).toEqual([
      { month: "2026-01", amountMinor: 100 },
      { month: "2026-02", amountMinor: 0 },
    ]);
    expect((await call("alice", "PUT", "/api/incomes/2026-13", { amountMinor: 1 })).status).toBe(400);
    expect((await call("alice", "PUT", "/api/incomes/2026-01", { amountMinor: -1 })).status).toBe(400);
  });
});

describe("two-user isolation, every endpoint", () => {
  it("bob cannot see or touch alice's data", async () => {
    const { call, typeId, spend, db } = await setup();
    const aYemek = await typeId("alice", "Yemek");
    const aCat = (await call("alice", "GET", "/api/categories")).body.categories[0].id as string;
    const aExp = (await spend("alice", aYemek, NOW)).body.id as string;
    await call("alice", "PUT", "/api/incomes/2026-01", { amountMinor: 9 });

    // lists never leak
    const bCats = (await call("bob", "GET", "/api/categories")).body.categories as { id: string }[];
    expect(bCats).toHaveLength(6);
    expect(bCats.map((c) => c.id)).not.toContain(aCat);
    const bTypes = (await call("bob", "GET", "/api/types?includeArchived=true")).body.types as { id: string }[];
    expect(bTypes).toHaveLength(13);
    expect(bTypes.map((t) => t.id)).not.toContain(aYemek);
    expect((await call("bob", "GET", "/api/expenses")).body.expenses).toEqual([]);
    expect((await call("bob", "GET", `/api/expenses?typeIds=${aYemek}&categoryIds=${aCat}`)).body.expenses).toEqual([]);
    expect((await call("bob", "GET", "/api/incomes")).body.incomes).toEqual([]);

    // other user's ids -> 404
    const patchCat = await call("bob", "PATCH", `/api/categories/${aCat}`, { name: "Hack" });
    expect(patchCat.status).toBe(404);
    expect(patchCat.body.error.code).toBe("NOT_FOUND");
    expect((await call("bob", "DELETE", `/api/categories/${aCat}`)).status).toBe(404);
    expect((await call("bob", "PATCH", `/api/types/${aYemek}`, { name: "Hack" })).status).toBe(404);
    expect((await call("bob", "DELETE", `/api/types/${aYemek}`)).status).toBe(404);
    expect((await call("bob", "POST", "/api/types", { categoryId: aCat, name: "Hack", icon: "x" })).status).toBe(404);
    const bYemek = await typeId("bob", "Yemek");
    expect((await call("bob", "PATCH", `/api/types/${bYemek}`, { categoryId: aCat })).status).toBe(404);
    expect((await call("bob", "POST", "/api/expenses", { id: randomUUID(), typeId: aYemek, amountMinor: 1, occurredAt: 1 })).status).toBe(404);
    const bExp = (await spend("bob", bYemek, NOW)).body.id as string;
    expect((await call("bob", "PATCH", `/api/expenses/${bExp}`, { typeId: aYemek })).status).toBe(404);
    expect((await call("bob", "PATCH", `/api/expenses/${aExp}`, { amountMinor: 5 })).status).toBe(404);
    expect((await call("bob", "DELETE", `/api/expenses/${aExp}`)).status).toBe(404);
    // Replaying alice's expense id as bob creates bob's own row, never exposes alice's.
    const replay = await call("bob", "POST", "/api/expenses", { id: aExp, typeId: bYemek, amountMinor: 1000, occurredAt: NOW });
    expect(replay.status).toBe(201);

    // alice's data intact
    expect(db.db.select().from(expenseTypes).where(eq(expenseTypes.userId, "alice")).all()).toHaveLength(13);
    const still = (await call("alice", "GET", "/api/expenses")).body.expenses as { id: string; typeId: string }[];
    expect(still).toHaveLength(1);
    expect(still[0]).toMatchObject({ id: aExp, typeId: aYemek });
    expect((await call("alice", "GET", "/api/incomes")).body.incomes).toEqual([{ month: "2026-01", amountMinor: 9 }]);
    expect((await call("bob", "PUT", "/api/incomes/2026-01", { amountMinor: 1 })).body.amountMinor).toBe(1);
    expect((await call("alice", "GET", "/api/incomes")).body.incomes[0].amountMinor).toBe(9);
  });
});
