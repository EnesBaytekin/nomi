import { randomUUID } from "node:crypto";
import { BoundsResponseSchema, CompareResponseSchema, SalaryResponseSchema, SeriesResponseSchema } from "@nomi/shared";
import { describe, expect, it } from "vitest";
import { createTestApp, headerAuthenticate } from "./helpers.js";
import { uuid, world } from "./stats-fixture.js";

const A = "alice";
const B = "bob";
const FOOD = uuid(1);
const INV = uuid(3);
const INC = uuid(4);
const OTHER = uuid(5);
const YEMEK = uuid(11);
const GOLD = uuid(14);
const EXTRA = uuid(15);
const LONELY = uuid(16);
const B_FOOD = uuid(51);
const B_YEMEK = uuid(61);
const NOW = Date.UTC(2026, 0, 15, 12);

async function setup() {
  const t = await createTestApp({ authenticate: headerAuthenticate, now: NOW });
  const w = world(t.db);
  w.user(A);
  w.user(B);
  w.category(A, FOOD, "Food", "spending", "#f97316");
  w.category(A, INV, "Invest", "investment", "#10b981");
  w.category(A, INC, "Gelir", "income", "#22c55e");
  w.category(A, OTHER, "Other", "spending", "#8b5cf6");
  w.type(A, YEMEK, FOOD, "Yemek");
  w.type(A, GOLD, INV, "Gold");
  w.type(A, EXTRA, INC, "Ek gelir");
  w.type(A, LONELY, OTHER, "Lonely");
  w.category(B, B_FOOD, "Food");
  w.type(B, B_YEMEK, B_FOOD, "Yemek");
  const call = async (user: string, method: string, url: string, payload?: unknown) => {
    const res = await t.app.inject({ method: method as "GET", url, headers: { "x-test-user": user }, ...(payload !== undefined ? { payload: payload as object } : {}) });
    return { status: res.statusCode, body: res.body ? (res.json() as any) : null }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  return { ...t, w, call };
}

describe("expenses direction", () => {
  it("create replay: missing direction means expense; a different direction is a 409", async () => {
    const { call } = await setup();
    const exp = { id: randomUUID(), typeId: YEMEK, amountMinor: 1000, occurredAt: NOW };
    const created = await call(A, "POST", "/api/expenses", exp);
    expect(created.status).toBe(201);
    expect(created.body.direction).toBe("expense");
    expect((await call(A, "POST", "/api/expenses", exp)).status).toBe(200);
    expect((await call(A, "POST", "/api/expenses", { ...exp, direction: "expense" })).status).toBe(200);
    const clash = await call(A, "POST", "/api/expenses", { ...exp, direction: "income" });
    expect([clash.status, clash.body.error.code]).toEqual([409, "IDEMPOTENCY_CONFLICT"]);

    const inc = { id: randomUUID(), typeId: YEMEK, amountMinor: 300, occurredAt: NOW, direction: "income" };
    const refund = await call(A, "POST", "/api/expenses", inc);
    expect([refund.status, refund.body.direction]).toEqual([201, "income"]);
    expect((await call(A, "POST", "/api/expenses", inc)).status).toBe(200);
    expect((await call(A, "POST", "/api/expenses", { ...inc, direction: undefined })).status).toBe(409);
    expect((await call(A, "POST", "/api/expenses", { ...inc, direction: "bogus" })).status).toBe(400);
  });

  it("a note-only PATCH keeps income; direction can be changed explicitly", async () => {
    const { call } = await setup();
    const id = randomUUID();
    await call(A, "POST", "/api/expenses", { id, typeId: EXTRA, amountMinor: 700, occurredAt: NOW, direction: "income" });
    const noted = await call(A, "PATCH", `/api/expenses/${id}`, { note: "maaş farkı" });
    expect([noted.status, noted.body.direction, noted.body.note]).toEqual([200, "income", "maaş farkı"]);
    expect((await call(A, "GET", `/api/expenses`)).body.expenses[0].direction).toBe("income");
    const flipped = await call(A, "PATCH", `/api/expenses/${id}`, { direction: "expense" });
    expect(flipped.body.direction).toBe("expense");
    expect((await call(A, "PATCH", `/api/expenses/${id}`, { amountMinor: 5 })).body.direction).toBe("expense");
  });

  it("lists with an optional direction filter", async () => {
    const { call, w } = await setup();
    w.expense(A, YEMEK, "2026-01-02", 100);
    w.entryIncome(A, YEMEK, "2026-01-03", 40);
    w.entryIncome(A, EXTRA, "2026-01-04", 900);
    const dirs = async (q: string) => (await call(A, "GET", `/api/expenses${q}`)).body.expenses.map((e: { direction: string }) => e.direction).sort();
    expect(await dirs("")).toEqual(["expense", "income", "income"]);
    expect(await dirs("?direction=income")).toEqual(["income", "income"]);
    expect(await dirs("?direction=expense")).toEqual(["expense"]);
    expect((await call(A, "GET", "/api/expenses?direction=x")).status).toBe(400);
  });
});

describe("stats with income entries", () => {
  it("refund on the same day, a later day and the next month; negative day, month and category", async () => {
    const { w, call } = await setup();
    w.expense(A, YEMEK, "2026-01-10", 1000);
    w.entryIncome(A, YEMEK, "2026-01-10", 300); // same day: net 700
    w.entryIncome(A, YEMEK, "2026-01-12", 200); // later day: -200 on that day
    w.entryIncome(A, YEMEK, "2026-02-03", 500); // next month: January stays 700-200, February is -500
    const day = SeriesResponseSchema.parse((await call(A, "GET", "/api/stats/series?from=2026-01-09&to=2026-01-13")).body);
    expect(day.totals).toEqual([0, 700, 0, -200, 0]);
    const month = SeriesResponseSchema.parse((await call(A, "GET", "/api/stats/series?from=2026-01-01&to=2026-02-28&bucket=month&groupBy=category")).body);
    expect(month.totals).toEqual([500, -500]);
    expect(month.series).toHaveLength(1);
    expect(month.series[0]).toMatchObject({ id: FOOD, amounts: [500, -500], totalMinor: 0 });
    const byType = SeriesResponseSchema.parse((await call(A, "GET", `/api/stats/series?from=2026-02-01&to=2026-02-28&bucket=month&groupBy=type&ids=${YEMEK}`)).body);
    expect(byType.series[0]!.totalMinor).toBe(-500);
  });

  it("scopes: spending, investment, income (natural sign) and all = spending+investment", async () => {
    const { w, call } = await setup();
    w.expense(A, YEMEK, "2026-01-10", 1000);
    w.expense(A, GOLD, "2026-01-10", 4000);
    w.entryIncome(A, EXTRA, "2026-01-10", 2500);
    w.expense(A, EXTRA, "2026-01-10", 100); // an expense on an income category reduces it
    const total = async (scope: string) =>
      SeriesResponseSchema.parse((await call(A, "GET", `/api/stats/series?from=2026-01-10&to=2026-01-10&scope=${scope}`)).body).totals[0];
    expect(await total("spending")).toBe(1000);
    expect(await total("investment")).toBe(4000);
    expect(await total("income")).toBe(2400);
    expect(await total("all")).toBe(5000);
    expect(await total("spending")).toBe(1000); // default unchanged
    const byIds = SeriesResponseSchema.parse((await call(A, "GET", `/api/stats/series?from=2026-01-10&to=2026-01-10&groupBy=category&ids=${INC}`)).body);
    expect(byIds.series[0]!.totalMinor).toBe(2400);
  });

  it("compare: percent is null when the base is not positive; isNew only for a zero base", async () => {
    const { w, call } = await setup();
    w.entryIncome(A, YEMEK, "2025-12-05", 500); // December net -500
    w.expense(A, YEMEK, "2026-01-05", 1000);
    w.expense(A, LONELY, "2026-01-06", 70); // new in January
    const body = CompareResponseSchema.parse((await call(A, "GET", "/api/stats/compare?month=2026-01&groupBy=category")).body);
    const food = body.items.find((i) => i.id === FOOD)!;
    expect(food.currentMinor).toBe(1000);
    expect(food.vsPreviousMonth).toEqual({ baseMinor: -500, deltaMinor: 1500, percent: null, isNew: false });
    const lonely = body.items.find((i) => i.id === OTHER)!;
    expect(lonely.vsPreviousMonth).toEqual({ baseMinor: 0, deltaMinor: 70, percent: null, isNew: true });
    expect(body.total.vsPreviousMonth.baseMinor).toBe(-500);
    expect(body.total.vsPreviousMonth.percent).toBeNull();
    // income categories are not comparable
    const bad = await call(A, "GET", `/api/stats/compare?month=2026-01&groupBy=category&ids=${INC}`);
    expect(bad.status).toBe(400);
  });

  it("compare: the averaging start month comes from the first expense entry, not from a refund", async () => {
    const { w, call } = await setup();
    w.entryIncome(A, YEMEK, "2025-10-05", 100); // not an expense: does not anchor the average
    w.expense(A, YEMEK, "2025-12-05", 600);
    w.expense(A, YEMEK, "2026-01-05", 900);
    const body = CompareResponseSchema.parse((await call(A, "GET", "/api/stats/compare?month=2026-01&groupBy=category")).body);
    expect(body.averageMonths).toBe(1);
    expect(body.total.vsAverage3Months.baseMinor).toBe(600);
  });

  it("salary: extra income, refunds and negative categories", async () => {
    const { w, call } = await setup();
    w.income(A, "2026-01", 100_000);
    w.expense(A, YEMEK, "2026-01-05", 30_000);
    w.entryIncome(A, YEMEK, "2026-01-06", 5_000); // refund: Food nets 25_000
    w.entryIncome(A, LONELY, "2026-01-07", 2_000); // category with only a refund: -2_000
    w.expense(A, GOLD, "2026-01-08", 20_000);
    w.entryIncome(A, EXTRA, "2026-01-09", 15_000);
    w.expense(A, EXTRA, "2026-01-10", 1_000);
    const s = SalaryResponseSchema.parse((await call(A, "GET", "/api/stats/salary?month=2026-01")).body);
    expect(s.spendingByCategory.map((c) => [c.categoryId, c.amountMinor])).toEqual([[FOOD, 25_000], [OTHER, -2_000]]);
    expect(s.investmentByCategory.map((c) => c.amountMinor)).toEqual([20_000]);
    expect(s.incomeByCategory.map((c) => [c.categoryId, c.kind, c.amountMinor])).toEqual([[INC, "income", 14_000]]);
    expect([s.spendingMinor, s.investmentMinor, s.extraIncomeMinor]).toEqual([23_000, 20_000, 14_000]);
    expect(s.remainderMinor).toBe(100_000 + 14_000 - 23_000 - 20_000);
    expect(s.overspentMinor).toBe(0);
  });

  it("salary: missing salary with extra income still has a remainder; overspent is max(0, -remainder)", async () => {
    const { w, call } = await setup();
    w.expense(A, YEMEK, "2026-02-05", 3_000);
    w.entryIncome(A, EXTRA, "2026-02-06", 1_000);
    const s = SalaryResponseSchema.parse((await call(A, "GET", "/api/stats/salary?month=2026-02")).body);
    expect([s.salaryMinor, s.extraIncomeMinor, s.remainderMinor, s.overspentMinor]).toEqual([null, 1_000, -2_000, 2_000]);
    // no salary, no extra income -> null
    const none = SalaryResponseSchema.parse((await call(A, "GET", "/api/stats/salary?month=2026-03")).body);
    expect([none.remainderMinor, none.overspentMinor]).toEqual([null, 0]);
    // a net-zero income category does not produce a row
    w.entryIncome(A, EXTRA, "2026-03-01", 100);
    w.expense(A, EXTRA, "2026-03-02", 100);
    const zero = SalaryResponseSchema.parse((await call(A, "GET", "/api/stats/salary?month=2026-03")).body);
    expect([zero.incomeByCategory, zero.extraIncomeMinor, zero.remainderMinor]).toEqual([[], 0, null]);
  });

  it("salary: the remainder does not change when a category's kind changes between spending and investment", async () => {
    const { w, call } = await setup();
    w.income(A, "2026-01", 100_000);
    w.expense(A, YEMEK, "2026-01-05", 30_000);
    w.entryIncome(A, YEMEK, "2026-01-06", 4_000);
    w.entryIncome(A, EXTRA, "2026-01-07", 9_000);
    const get = async () => SalaryResponseSchema.parse((await call(A, "GET", "/api/stats/salary?month=2026-01")).body);
    const before = await get();
    expect((await call(A, "PATCH", `/api/categories/${FOOD}`, { kind: "investment" })).status).toBe(200);
    const after = await get();
    expect(after.remainderMinor).toBe(before.remainderMinor);
    expect([before.spendingMinor, before.investmentMinor]).toEqual([26_000, 0]);
    expect([after.spendingMinor, after.investmentMinor]).toEqual([0, 26_000]);
  });

  it("bounds: null when empty, first entry of any direction otherwise, per user", async () => {
    const { w, call } = await setup();
    const get = async (u: string) => BoundsResponseSchema.parse((await call(u, "GET", "/api/stats/bounds")).body);
    expect(await get(A)).toEqual({ firstDate: null });
    w.entryIncome(A, EXTRA, "2025-06-15", 10);
    w.expense(A, YEMEK, "2025-08-01", 10);
    expect(await get(A)).toEqual({ firstDate: "2025-06-15" });
    expect(await get(B)).toEqual({ firstDate: null });
    w.expense(B, B_YEMEK, "2024-01-01", 10);
    expect(await get(B)).toEqual({ firstDate: "2024-01-01" });
    expect(await get(A)).toEqual({ firstDate: "2025-06-15" });
    expect((await call(A, "GET", "/api/stats/bounds")).status).toBe(200);
  });

  it("isolation: another user's income entries never show up", async () => {
    const { w, call } = await setup();
    w.entryIncome(B, B_YEMEK, "2026-01-10", 9_999);
    w.expense(A, YEMEK, "2026-01-10", 100);
    const s = SeriesResponseSchema.parse((await call(A, "GET", "/api/stats/series?from=2026-01-10&to=2026-01-10")).body);
    expect(s.totals).toEqual([100]);
    expect((await call(A, "GET", "/api/expenses?direction=income")).body.expenses).toEqual([]);
    const sal = SalaryResponseSchema.parse((await call(A, "GET", "/api/stats/salary?month=2026-01")).body);
    expect(sal.spendingMinor).toBe(100);
  });
});
