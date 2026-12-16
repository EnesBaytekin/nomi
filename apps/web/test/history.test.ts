import type { Category, Expense, ExpenseType } from "@nomi/shared";
import { describe, expect, it } from "vitest";
import { filtersToParams, type HistoryFilters, legacyHistoryPath, parseFilters } from "../src/features/history/filters";
import { groupByDay, mergeUnsent } from "../src/features/history/groupExpenses";
import { isTypeAllowed, kindOfType, typesForDirection } from "../src/lib/entryTypes";
import { sanitizeCatalog } from "../src/lib/catalogCache";
import { netEffectKurus, signedKurus } from "../src/lib/signed";

const e = (id: string, date: string, amount: number, typeId = "sp", direction: "expense" | "income" = "expense", occurredAt = 0): Expense => ({
  id,
  typeId,
  amountMinor: amount,
  direction,
  occurredAt,
  localDate: date,
  note: null,
  createdAt: 0,
  updatedAt: 0,
});
const kinds = { sp: "spending", inv: "investment", inc: "income" } as const;
const kindOf = (x: Expense) => kinds[x.typeId as keyof typeof kinds];

describe("groupByDay", () => {
  const list = [
    e("1", "2026-12-16", 100),
    e("2", "2026-12-16", 5000, "inv"),
    e("3", "2026-12-16", 3000, "sp", "income"),
    e("4", "2026-12-16", 7000, "inc", "income"),
    e("5", "2026-12-15", 300),
    e("6", "2026-12-15", 50),
  ];
  it("nets each kind with its natural sign", () => {
    const g = groupByDay(list, kindOf, false);
    expect(g.map((x) => [x.date, x.spendingNetMinor, x.investmentNetMinor, x.incomeNetMinor, x.complete])).toEqual([
      ["2026-12-16", 100 - 3000, 5000, 7000, true],
      ["2026-12-15", 350, 0, 0, true],
    ]);
  });
  it("marks the last day incomplete while more pages exist", () => {
    expect(groupByDay(list, kindOf, true).map((x) => x.complete)).toEqual([true, false]);
  });
  it("handles an empty list", () => {
    expect(groupByDay([], kindOf, true)).toEqual([]);
  });
});

describe("filters and URLs", () => {
  it("reads bas, bit, tur, kat and yon", () => {
    const f = parseFilters(new URLSearchParams("bas=2026-12-01&bit=2026-12-31&kat=a,b&tur=c&yon=gelir"));
    expect(f).toEqual({ from: "2026-12-01", to: "2026-12-31", direction: "income", typeIds: ["c"], categoryIds: ["a", "b"] });
    expect(parseFilters(new URLSearchParams("yon=gider")).direction).toBe("expense");
  });
  it("ignores junk and orders a reversed range", () => {
    const f = parseFilters(new URLSearchParams("bas=2026-12-31&bit=2026-12-01&yon=x&tur=,,"));
    expect(f).toMatchObject({ from: "2026-12-01", to: "2026-12-31", direction: null, typeIds: [] });
    expect(parseFilters(new URLSearchParams("bas=bugun")).from).toBe("");
  });
  it("round-trips and keeps the URL clean by default", () => {
    expect(filtersToParams(parseFilters(new URLSearchParams())).toString()).toBe("");
    const q = "bas=2026-12-01&bit=2026-12-31&yon=gider&kat=a&tur=c";
    expect(filtersToParams(parseFilters(new URLSearchParams(q))).toString()).toBe(q);
  });
  it("redirects only the old harcamalar tab and keeps its filters", () => {
    expect(legacyHistoryPath("?sekme=harcamalar&bas=2026-12-01&bit=2026-12-16&kat=a&ay=2026-11")).toBe("/gecmis?bas=2026-12-01&bit=2026-12-16&kat=a");
    expect(legacyHistoryPath("?sekme=harcamalar")).toBe("/gecmis");
    expect(legacyHistoryPath("?sekme=maas")).toBeNull();
    expect(legacyHistoryPath("")).toBeNull();
  });
});

describe("mergeUnsent", () => {
  const none: HistoryFilters = { from: "", to: "", direction: null, typeIds: [], categoryIds: [] };
  const item = (id: string, over: object = {}, kind: "create" | "delete" = "create", state = "pending") =>
    ({ seq: 1, userId: "u", kind, expenseId: id, state, attempted: false, attempts: 0, createdAt: 5, ...(kind === "create" ? { payload: { id, typeId: "sp", amountMinor: 900, occurredAt: 10_000, ...over } } : {}) }) as never;
  const tz = "Europe/Istanbul";
  const cat = (t: string) => (t === "sp" ? "cat-sp" : undefined);

  it("shows an unsent create once, newest first, and hides deleted entries", () => {
    const server = [e("s1", "1970-01-01", 100, "sp", "expense", 5000), e("s2", "1970-01-01", 100, "sp", "expense", 1000)];
    const out = mergeUnsent(server, [item("u1"), item("u1b", {}, "create"), item("s2", {}, "delete")], none, tz, cat, false);
    expect(out.map((x) => [x.id, x.unsent])).toEqual([["u1b", "pending"], ["u1", "pending"], ["s1", undefined]]);
  });
  it("does not duplicate an item that is already on the server", () => {
    const out = mergeUnsent([e("a", "1970-01-01", 900, "sp", "expense", 10_000)], [item("a")], none, tz, cat, false);
    expect(out).toHaveLength(1);
    expect(out[0]!.unsent).toBeUndefined();
  });
  it("applies direction, type and category filters, and a missing direction means expense", () => {
    const o = [item("x"), item("y", { direction: "income" })];
    expect(mergeUnsent([], o, { ...none, direction: "income" }, tz, cat, false).map((x) => x.id)).toEqual(["y"]);
    expect(mergeUnsent([], o, { ...none, direction: "expense" }, tz, cat, false).map((x) => x.id)).toEqual(["x"]);
    expect(mergeUnsent([], o, { ...none, categoryIds: ["cat-sp"] }, tz, cat, false)).toHaveLength(2);
    expect(mergeUnsent([], o, { ...none, typeIds: ["other"] }, tz, cat, false)).toHaveLength(0);
    expect(mergeUnsent([], o, { ...none, from: "2030-01-01" }, tz, cat, false)).toHaveLength(0);
  });
  it("marks rejected items and waits for older pages", () => {
    expect(mergeUnsent([], [item("f", {}, "create", "failed")], none, tz, cat, false)[0]!.unsent).toBe("failed");
    const server = [e("s1", "1970-01-01", 1, "sp", "expense", 50_000)];
    expect(mergeUnsent(server, [item("old")], none, tz, cat, true)).toHaveLength(1);
  });
});

describe("type lists per direction", () => {
  const cats: Category[] = [
    { id: "c1", name: "Yeme", color: "#111111", sortOrder: 0, kind: "spending" },
    { id: "c2", name: "Yatırım", color: "#222222", sortOrder: 1, kind: "investment" },
    { id: "c3", name: "Gelir", color: "#333333", sortOrder: 2, kind: "income" },
  ];
  const t = (id: string, categoryId: string, sortOrder: number): ExpenseType => ({ id, categoryId, name: id, icon: "x", sortOrder, archivedAt: null });
  const types = [t("ek", "c3", 5), t("yemek", "c1", 0), t("altin", "c2", 3), t("ulasim", "c1", 1)];

  it("Gider: spending and investment in user order, income types hidden", () => {
    const s = typesForDirection(types, cats, "expense");
    expect(s.primary.map((x) => x.type.id)).toEqual(["yemek", "ulasim", "altin"]);
    expect(s.refund).toEqual([]);
  });
  it("Gelir: income types first, then the rest as refunds", () => {
    const s = typesForDirection(types, cats, "income");
    expect(s.primary.map((x) => x.type.id)).toEqual(["ek"]);
    expect(s.refund.map((x) => x.type.id)).toEqual(["yemek", "ulasim", "altin"]);
  });
  it("only income may go on income-kind types", () => {
    expect(isTypeAllowed("expense", "income")).toBe(false);
    expect(isTypeAllowed("income", "income")).toBe(true);
    expect(isTypeAllowed("expense", "spending")).toBe(true);
    expect(isTypeAllowed("expense", undefined)).toBe(true);
    expect(kindOfType("ek", types, cats)).toBe("income");
    expect(kindOfType("nope", types, cats)).toBeUndefined();
  });
});

describe("signed text", () => {
  it("uses a sign for both directions", () => {
    expect(signedKurus("expense", 1250)).toBe("−₺12,50");
    expect(signedKurus("income", 1250)).toBe("+₺12,50");
    expect(netEffectKurus(5000)).toBe("−₺50,00");
    expect(netEffectKurus(-5000)).toBe("+₺50,00");
    expect(netEffectKurus(0)).toBe("₺0,00");
  });
});

describe("cached catalog of an older shape", () => {
  it("accepts today's shape and drops a broken one instead of throwing", () => {
    const ok = { types: [], categories: [{ id: "0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a", name: "x", color: "#000000", sortOrder: 0, kind: "spending" }] };
    expect(sanitizeCatalog(ok)).not.toBeNull();
    expect(sanitizeCatalog({ types: [], categories: [{ id: "x", name: "x", color: "#000", sortOrder: 0 }] })).toBeNull();
    expect(sanitizeCatalog(null)).toBeNull();
    expect(sanitizeCatalog({ types: "x" })).toBeNull();
  });
});
