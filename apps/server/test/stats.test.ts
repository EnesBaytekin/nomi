import { CompareResponseSchema, SalaryResponseSchema, SeriesResponseSchema } from "@nomi/shared";
import { describe, expect, it } from "vitest";
import { createTestApp, headerAuthenticate } from "./helpers.js";
import { uuid, world } from "./stats-fixture.js";
import type { World } from "./stats-fixture.js";

const A = "alice";
const B = "bob";
// Alice's catalog
const FOOD = uuid(1);
const DIGI = uuid(2);
const INV = uuid(3);
const YEMEK = uuid(11);
const SNACK = uuid(12);
const AI = uuid(13);
const GOLD = uuid(14);
const UNUSED = uuid(15);
// Bob's catalog (distinct ids)
const B_FOOD = uuid(51);
const B_YEMEK = uuid(61);

async function setup(opts: { now?: number; timezone?: string } = {}) {
  const t = await createTestApp({ authenticate: headerAuthenticate, ...(opts.now !== undefined ? { now: opts.now } : {}) });
  const w = world(t.db);
  w.user(A, opts.timezone);
  w.user(B);
  w.category(A, FOOD, "Food", "spending", "#f97316");
  w.category(A, DIGI, "Digital", "spending", "#8b5cf6");
  w.category(A, INV, "Invest", "investment", "#10b981");
  w.type(A, YEMEK, FOOD, "Yemek");
  w.type(A, SNACK, FOOD, "Snack");
  w.type(A, AI, DIGI, "AI");
  w.type(A, GOLD, INV, "Gold");
  w.type(A, UNUSED, FOOD, "Unused");
  w.category(B, B_FOOD, "Food", "spending");
  w.type(B, B_YEMEK, B_FOOD, "Yemek");
  const get = async (url: string, user: string | null = A) => {
    const res = await t.app.inject({ url, headers: user ? { "x-test-user": user } : {} });
    return res;
  };
  return { ...t, w, get };
}

function seriesBasic(w: World) {
  w.expense(A, YEMEK, "2026-01-01", 1000);
  w.expense(A, YEMEK, "2026-01-01", 500);
  w.expense(A, SNACK, "2026-01-03", 250);
  w.expense(A, AI, "2026-01-03", 4000);
  w.expense(A, GOLD, "2026-01-03", 99999);
}

describe("GET /api/stats/series", () => {
  it("day buckets with empty days, investment excluded by default", async () => {
    const { w, get } = await setup();
    seriesBasic(w);
    const res = await get("/api/stats/series?from=2026-01-01&to=2026-01-05");
    expect(res.statusCode).toBe(200);
    const body = SeriesResponseSchema.parse(res.json());
    expect(body.buckets).toEqual(["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05"]);
    expect(body.totals).toEqual([1500, 0, 4250, 0, 0]);
    expect(body.series).toEqual([{ id: null, name: null, color: null, amounts: [1500, 0, 4250, 0, 0], totalMinor: 5750 }]);
    const inv = (await get("/api/stats/series?from=2026-01-01&to=2026-01-05&scope=investment")).json();
    expect(inv.totals).toEqual([0, 0, 99999, 0, 0]);
    const all = (await get("/api/stats/series?from=2026-01-01&to=2026-01-05&scope=all")).json();
    expect(all.totals).toEqual([1500, 0, 104249, 0, 0]);
  });

  it("week buckets cross a year boundary; rows outside the range are ignored", async () => {
    const { w, get } = await setup();
    w.expense(A, YEMEK, "2024-12-27", 9999); // before from
    w.expense(A, YEMEK, "2024-12-29", 100); // Sunday, week of 12-23
    w.expense(A, YEMEK, "2024-12-30", 200); // Monday
    w.expense(A, YEMEK, "2025-01-05", 300); // Sunday of same week
    w.expense(A, YEMEK, "2025-01-06", 400);
    w.expense(A, YEMEK, "2025-01-13", 9999); // after to
    const body = (await get("/api/stats/series?from=2024-12-28&to=2025-01-12&bucket=week")).json();
    expect(body.buckets).toEqual(["2024-12-23", "2024-12-30", "2025-01-06"]);
    expect(body.totals).toEqual([100, 500, 400]);
  });

  it("month buckets with empty months and partial first/last months", async () => {
    const { w, get } = await setup();
    w.expense(A, YEMEK, "2025-11-10", 777); // before from
    w.expense(A, YEMEK, "2025-11-15", 100);
    w.expense(A, YEMEK, "2025-11-30", 200);
    w.expense(A, YEMEK, "2025-12-31", 300);
    w.expense(A, YEMEK, "2026-01-01", 400);
    w.expense(A, YEMEK, "2026-02-10", 500);
    w.expense(A, YEMEK, "2026-02-11", 888); // after to
    const body = (await get("/api/stats/series?from=2025-11-15&to=2026-02-10&bucket=month")).json();
    expect(body.buckets).toEqual(["2025-11-01", "2025-12-01", "2026-01-01", "2026-02-01"]);
    expect(body.totals).toEqual([300, 300, 400, 500]);
    const empty = (await get("/api/stats/series?from=2030-01-01&to=2030-03-31&bucket=month")).json();
    expect(empty.buckets).toEqual(["2030-01-01", "2030-02-01", "2030-03-01"]);
    expect(empty.totals).toEqual([0, 0, 0]);
  });

  it("groupBy=type ranks by total, ties by name then id; archived types count", async () => {
    const { w, get } = await setup();
    seriesBasic(w);
    w.expense(A, SNACK, "2026-01-02", 1250); // snack total 1500 == yemek total 1500
    w.archive(A, AI);
    const body = (await get("/api/stats/series?from=2026-01-01&to=2026-01-03&groupBy=type")).json();
    expect(body.series.map((s: { name: string; amounts: number[]; totalMinor: number; color: string }) => [s.name, s.amounts, s.totalMinor, s.color])).toEqual([
      ["AI", [0, 0, 4000], 4000, "#8b5cf6"],
      ["Snack", [0, 1250, 250], 1500, "#f97316"],
      ["Yemek", [1500, 0, 0], 1500, "#f97316"],
    ]);
    expect(body.totals).toEqual([1500, 1250, 4250]);
  });

  it("requested ids are zero-filled, keep request order, ignore scope", async () => {
    const { w, get } = await setup();
    seriesBasic(w);
    const body = (await get(`/api/stats/series?from=2026-01-01&to=2026-01-03&groupBy=type&ids=${UNUSED},${AI},${GOLD},${AI}`)).json();
    expect(body.series.map((s: { id: string; amounts: number[] }) => [s.id, s.amounts])).toEqual([
      [UNUSED, [0, 0, 0]],
      [AI, [0, 0, 4000]],
      [GOLD, [0, 0, 99999]],
    ]);
    expect(body.totals).toEqual([0, 0, 103999]);
    const cat = (await get(`/api/stats/series?from=2026-01-01&to=2026-01-03&groupBy=category&ids=${DIGI},${FOOD}`)).json();
    expect(cat.series.map((s: { name: string; amounts: number[] }) => [s.name, s.amounts])).toEqual([
      ["Digital", [0, 0, 4000]],
      ["Food", [1500, 0, 250]],
    ]);
    // ids are ignored for groupBy=none
    const none = (await get(`/api/stats/series?from=2026-01-01&to=2026-01-03&ids=${UNUSED}`)).json();
    expect(none.totals).toEqual([1500, 0, 4250]);
  });

  it("recategorising a type regroups its whole history", async () => {
    const { w, get } = await setup();
    seriesBasic(w);
    const url = "/api/stats/series?from=2026-01-01&to=2026-01-03&groupBy=category";
    const before = (await get(url)).json();
    expect(before.series.map((s: { name: string; totalMinor: number }) => [s.name, s.totalMinor])).toEqual([["Digital", 4000], ["Food", 1750]]);
    w.moveType(A, SNACK, DIGI);
    const after = (await get(url)).json();
    expect(after.series.map((s: { name: string; amounts: number[] }) => [s.name, s.amounts])).toEqual([
      ["Digital", [0, 0, 4250]],
      ["Food", [1500, 0, 0]],
    ]);
  });

  it("validates range, order, ids and auth", async () => {
    const { get } = await setup();
    const ok = await get("/api/stats/series?from=2016-01-01&to=2026-01-07"); // exactly 3660 days
    expect(ok.statusCode).toBe(200);
    expect(ok.json().buckets).toHaveLength(3660);
    const tooLong = await get("/api/stats/series?from=2016-01-01&to=2026-01-08"); // 3661 days
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json().error.code).toBe("VALIDATION_ERROR");
    expect((await get("/api/stats/series?from=2026-02-01&to=2026-01-01")).statusCode).toBe(400);
    expect((await get("/api/stats/series?from=2026-02-30&to=2026-03-01")).statusCode).toBe(400);
    expect((await get("/api/stats/series?from=2026-01-01&to=2026-01-02&bucket=year")).statusCode).toBe(400);
    const six = [1, 2, 3, 4, 5, 6].map(uuid).join(",");
    expect((await get(`/api/stats/series?from=2026-01-01&to=2026-01-02&groupBy=type&ids=${six}`)).statusCode).toBe(400);
    expect((await get("/api/stats/series?from=2026-01-01&to=2026-01-02", null)).statusCode).toBe(401);
  });
});

describe("GET /api/stats/compare", () => {
  function dataset(w: World) {
    // January (current, today = 15th)
    w.expense(A, YEMEK, "2026-01-10", 1000);
    w.expense(A, YEMEK, "2026-01-16", 5000); // after today
    w.expense(A, AI, "2026-01-15", 3000);
    w.expense(A, GOLD, "2026-01-05", 7000); // investment
    // December
    w.expense(A, YEMEK, "2025-12-15", 600);
    w.expense(A, YEMEK, "2025-12-16", 9000); // day 16 not counted
    w.expense(A, SNACK, "2025-12-01", 400);
    // November
    w.expense(A, YEMEK, "2025-11-02", 300);
    w.expense(A, SNACK, "2025-11-30", 5000);
    // October
    w.expense(A, YEMEK, "2025-10-15", 900);
    w.expense(A, AI, "2025-10-01", 600);
  }

  it("current month by type: days 1..today vs previous month and 3-month average", async () => {
    const { w, get } = await setup();
    dataset(w);
    const res = await get("/api/stats/compare?month=2026-01&groupBy=type");
    expect(res.statusCode).toBe(200);
    const body = CompareResponseSchema.parse(res.json());
    expect(body.comparedDays).toBe(15);
    expect(body.previousMonth).toBe("2025-12");
    expect(body.total).toEqual({
      id: null, name: "Toplam", color: null, currentMinor: 4000,
      vsPreviousMonth: { baseMinor: 1000, deltaMinor: 3000, percent: 300, isNew: false },
      vsAverage3Months: { baseMinor: 933, deltaMinor: 3067, percent: 328.7, isNew: false },
    });
    expect(body.items.map((i) => [i.name, i.currentMinor, i.vsPreviousMonth, i.vsAverage3Months])).toEqual([
      ["AI", 3000,
        { baseMinor: 0, deltaMinor: 3000, percent: null, isNew: true },
        { baseMinor: 200, deltaMinor: 2800, percent: 1400, isNew: false }],
      ["Yemek", 1000,
        { baseMinor: 600, deltaMinor: 400, percent: 66.7, isNew: false },
        { baseMinor: 600, deltaMinor: 400, percent: 66.7, isNew: false }],
      ["Snack", 0,
        { baseMinor: 400, deltaMinor: -400, percent: -100, isNew: false },
        { baseMinor: 133, deltaMinor: -133, percent: -100, isNew: false }],
    ]);
  });

  it("by category uses the current type-to-category mapping", async () => {
    const { w, get } = await setup();
    dataset(w);
    w.moveType(A, SNACK, DIGI);
    const body = (await get("/api/stats/compare?month=2026-01&groupBy=category")).json();
    expect(body.groupBy).toBe("category");
    expect(body.items.map((i: { name: string }) => i.name)).toEqual(["Digital", "Food"]);
    const [digi, food] = body.items;
    expect(digi.currentMinor).toBe(3000);
    expect(digi.vsPreviousMonth).toEqual({ baseMinor: 400, deltaMinor: 2600, percent: 650, isNew: false });
    expect(digi.vsAverage3Months).toEqual({ baseMinor: 333, deltaMinor: 2667, percent: 800.9, isNew: false });
    expect(food.vsPreviousMonth).toEqual({ baseMinor: 600, deltaMinor: 400, percent: 66.7, isNew: false });
    expect(food.vsAverage3Months).toEqual({ baseMinor: 600, deltaMinor: 400, percent: 66.7, isNew: false });
  });

  it("ids: zero-filled items, 404 for foreign/unknown ids, 400 for investment ids", async () => {
    const { w, get } = await setup();
    dataset(w);
    const body = (await get(`/api/stats/compare?month=2026-01&groupBy=type&ids=${SNACK},${UNUSED}`)).json();
    expect(body.items.map((i: { name: string; currentMinor: number; vsPreviousMonth: { deltaMinor: number } }) => [i.name, i.currentMinor, i.vsPreviousMonth.deltaMinor])).toEqual([
      ["Unused", 0, 0],
      ["Snack", 0, -400],
    ]);
    expect(body.items[0].vsPreviousMonth).toEqual({ baseMinor: 0, deltaMinor: 0, percent: null, isNew: false });
    expect(body.total.currentMinor).toBe(4000);
    const foreign = await get(`/api/stats/compare?month=2026-01&groupBy=type&ids=${B_YEMEK}`);
    expect(foreign.statusCode).toBe(404);
    expect(JSON.stringify(foreign.json())).not.toContain("Yemek");
    expect((await get(`/api/stats/compare?month=2026-01&groupBy=type&ids=${uuid(999)}`)).statusCode).toBe(404);
    expect((await get(`/api/stats/compare?month=2026-01&groupBy=type&ids=${GOLD}`)).statusCode).toBe(400);
  });

  it("clamps days to month length: 31 March against February", async () => {
    const { w, get } = await setup({ now: Date.UTC(2026, 2, 31, 12) });
    w.expense(A, YEMEK, "2026-03-31", 100);
    w.expense(A, YEMEK, "2026-02-28", 50);
    w.expense(A, YEMEK, "2026-01-31", 70);
    w.expense(A, YEMEK, "2025-12-31", 30);
    const body = (await get("/api/stats/compare?month=2026-03&groupBy=type")).json();
    expect(body.comparedDays).toBe(31);
    expect(body.items[0].vsPreviousMonth).toEqual({ baseMinor: 50, deltaMinor: 50, percent: 100, isNew: false });
    expect(body.items[0].vsAverage3Months).toEqual({ baseMinor: 50, deltaMinor: 50, percent: 100, isNew: false });
  });

  it("past month: base months count in full; leap February", async () => {
    const { w, get } = await setup({ now: Date.UTC(2028, 2, 15, 12) });
    w.expense(A, YEMEK, "2028-02-29", 100);
    w.expense(A, YEMEK, "2028-01-29", 200);
    w.expense(A, YEMEK, "2028-01-30", 999); // counted: January is compared in full
    w.expense(A, YEMEK, "2027-01-28", 10);
    w.expense(A, YEMEK, "2027-01-29", 20);
    const leap = (await get("/api/stats/compare?month=2028-02&groupBy=type")).json();
    expect(leap.comparedDays).toBe(29);
    expect(leap.averageMonths).toBe(3);
    expect(leap.items[0].currentMinor).toBe(100);
    expect(leap.items[0].vsPreviousMonth).toEqual({ baseMinor: 1199, deltaMinor: -1099, percent: -91.7, isNew: false });
    expect(leap.items[0].vsAverage3Months).toEqual({ baseMinor: 400, deltaMinor: -300, percent: -75, isNew: false });
    const plain = (await get("/api/stats/compare?month=2027-02&groupBy=type")).json();
    expect(plain.comparedDays).toBe(28);
    expect(plain.averageMonths).toBe(1); // tracking started 2027-01
    expect(plain.items[0].vsPreviousMonth).toEqual({ baseMinor: 30, deltaMinor: -30, percent: -100, isNew: false });
    expect(plain.items[0].vsAverage3Months.baseMinor).toBe(30);
  });

  it("past February is compared against all 31 days of January", async () => {
    const { w, get } = await setup({ now: Date.UTC(2026, 2, 10, 12) });
    w.expense(A, YEMEK, "2026-02-10", 100);
    w.expense(A, YEMEK, "2026-01-05", 200);
    w.expense(A, YEMEK, "2026-01-31", 300);
    w.expense(A, YEMEK, "2025-12-20", 50);
    const body = (await get("/api/stats/compare?month=2026-02&groupBy=type")).json();
    expect(body.comparedDays).toBe(28);
    expect(body.averageMonths).toBe(2); // Jan and Dec; Nov predates the first expense
    expect(body.items[0].vsPreviousMonth).toEqual({ baseMinor: 500, deltaMinor: -400, percent: -80, isNew: false });
    expect(body.items[0].vsAverage3Months).toEqual({ baseMinor: 275, deltaMinor: -175, percent: -63.6, isNew: false });
    expect(body.total.vsPreviousMonth.baseMinor).toBe(500);
    expect(body.total.vsAverage3Months.baseMinor).toBe(275);
  });

  it("average covers only months since the first expense (1st, 2nd, 3rd month, zero month)", async () => {
    // Today = Jan 15 2026.
    const first = await setup();
    first.w.expense(A, YEMEK, "2026-01-10", 400);
    const b1 = (await first.get("/api/stats/compare?month=2026-01&groupBy=type")).json();
    expect(b1.averageMonths).toBe(0);
    expect(b1.items[0].vsAverage3Months).toEqual({ baseMinor: 0, deltaMinor: 400, percent: null, isNew: true });
    expect(b1.total.vsAverage3Months).toEqual({ baseMinor: 0, deltaMinor: 400, percent: null, isNew: true });

    const second = await setup();
    second.w.expense(A, YEMEK, "2025-12-10", 100);
    second.w.expense(A, YEMEK, "2025-12-20", 999); // after day 15
    second.w.expense(A, YEMEK, "2026-01-10", 400);
    const b2 = (await second.get("/api/stats/compare?month=2026-01&groupBy=type")).json();
    expect(b2.averageMonths).toBe(1);
    expect(b2.items[0].vsAverage3Months).toEqual({ baseMinor: 100, deltaMinor: 300, percent: 300, isNew: false });

    const third = await setup();
    third.w.expense(A, YEMEK, "2025-11-10", 101);
    third.w.expense(A, YEMEK, "2025-12-10", 200);
    third.w.expense(A, YEMEK, "2026-01-10", 400);
    const b3 = (await third.get("/api/stats/compare?month=2026-01&groupBy=type")).json();
    expect(b3.averageMonths).toBe(2);
    expect(b3.items[0].vsAverage3Months).toEqual({ baseMinor: 151, deltaMinor: 249, percent: 164.9, isNew: false }); // 301/2 = 150.5 rounds up

    const zero = await setup();
    zero.w.expense(A, YEMEK, "2025-10-05", 90);
    zero.w.expense(A, YEMEK, "2025-12-10", 60); // November is empty but counts as zero
    zero.w.expense(A, YEMEK, "2026-01-10", 300);
    const b4 = (await zero.get("/api/stats/compare?month=2026-01&groupBy=type")).json();
    expect(b4.averageMonths).toBe(3);
    expect(b4.items[0].vsAverage3Months).toEqual({ baseMinor: 50, deltaMinor: 250, percent: 500, isNew: false });
  });

  it("the tracking start is per user", async () => {
    const { w, get } = await setup();
    w.expense(A, YEMEK, "2026-01-10", 400);
    w.expense(B, B_YEMEK, "2025-01-01", 5);
    w.expense(B, B_YEMEK, "2025-12-10", 300);
    w.expense(B, B_YEMEK, "2026-01-10", 600);
    const a = (await get("/api/stats/compare?month=2026-01&groupBy=type")).json();
    expect(a.averageMonths).toBe(0);
    const b = (await get("/api/stats/compare?month=2026-01&groupBy=type", B)).json();
    expect(b.averageMonths).toBe(3);
    expect(b.items[0].vsAverage3Months).toEqual({ baseMinor: 100, deltaMinor: 500, percent: 500, isNew: false });
  });

  it("today follows the user's timezone; future months are rejected with 400", async () => {
    // 2026-02-01 05:00Z is already Feb 1 in Istanbul (UTC+3) but still Jan 31 in Los Angeles.
    const now = Date.UTC(2026, 1, 1, 5);
    const ist = await setup({ now });
    ist.w.expense(A, YEMEK, "2026-02-01", 10);
    const a = (await ist.get("/api/stats/compare?month=2026-02&groupBy=type")).json();
    expect(a.comparedDays).toBe(1);
    expect(a.total.currentMinor).toBe(10);
    const la = await setup({ now, timezone: "America/Los_Angeles" });
    const future = await la.get("/api/stats/compare?month=2026-02&groupBy=type");
    expect(future.statusCode).toBe(400);
    expect(future.json().error.code).toBe("VALIDATION_ERROR");
    const jan = (await la.get("/api/stats/compare?month=2026-01&groupBy=type")).json();
    expect(jan.comparedDays).toBe(31);
  });

  it("empty history gives zeros without errors", async () => {
    const { get } = await setup();
    const body = (await get("/api/stats/compare?month=2026-01")).json();
    expect(body.items).toEqual([]);
    expect(body.total.vsPreviousMonth).toEqual({ baseMinor: 0, deltaMinor: 0, percent: null, isNew: false });
    expect((await get("/api/stats/compare?month=2026-01", null)).statusCode).toBe(401);
  });
});

describe("GET /api/stats/salary", () => {
  it("missing income: null salary, no remainder, no overspending", async () => {
    const { w, get } = await setup();
    w.expense(A, YEMEK, "2025-10-05", 1200);
    const body = SalaryResponseSchema.parse((await get("/api/stats/salary?month=2025-10")).json());
    expect(body).toEqual({
      month: "2025-10", salaryMinor: null, salarySourceMonth: null,
      spendingByCategory: [{ categoryId: FOOD, name: "Food", color: "#f97316", kind: "spending", amountMinor: 1200 }],
      investmentByCategory: [], incomeByCategory: [], spendingMinor: 1200, investmentMinor: 0, extraIncomeMinor: 0,
      remainderMinor: null, overspentMinor: 0,
    });
  });

  it("carried-forward income, month boundaries, archived types, investment, tie order", async () => {
    const { w, get } = await setup();
    w.category(A, uuid(4), "Kisisel");
    w.type(A, uuid(16), uuid(4), "Care");
    w.income(A, "2025-11", 100_000);
    w.expense(A, YEMEK, "2025-11-30", 9999); // previous month
    w.expense(A, YEMEK, "2025-12-01", 3000);
    w.expense(A, SNACK, "2025-12-31", 1000);
    w.expense(A, AI, "2025-12-10", 2500);
    w.expense(A, uuid(16), "2025-12-11", 2500);
    w.expense(A, GOLD, "2025-12-12", 10_000);
    w.expense(A, YEMEK, "2026-01-01", 9999); // next month
    w.archive(A, AI);
    const body = (await get("/api/stats/salary?month=2025-12")).json();
    expect(body.salaryMinor).toBe(100_000);
    expect(body.salarySourceMonth).toBe("2025-11");
    expect(body.spendingByCategory.map((c: { name: string; amountMinor: number }) => [c.name, c.amountMinor])).toEqual([
      ["Food", 4000], ["Digital", 2500], ["Kisisel", 2500],
    ]);
    expect(body.investmentByCategory.map((c: { name: string; amountMinor: number }) => [c.name, c.amountMinor])).toEqual([["Invest", 10_000]]);
    expect(body.spendingMinor).toBe(9000);
    expect(body.investmentMinor).toBe(10_000);
    expect(body.remainderMinor).toBe(81_000);
    expect(body.overspentMinor).toBe(0);
  });

  it("explicit zero salary is a set value, and overspending is reported", async () => {
    const { w, get } = await setup();
    w.income(A, "2025-12", 5000);
    w.income(A, "2026-01", 0);
    w.expense(A, YEMEK, "2025-12-02", 4000);
    w.expense(A, GOLD, "2025-12-03", 3500);
    const over = (await get("/api/stats/salary?month=2025-12")).json();
    expect([over.salaryMinor, over.remainderMinor, over.overspentMinor]).toEqual([5000, -2500, 2500]);
    w.expense(A, YEMEK, "2026-01-02", 300);
    w.expense(A, GOLD, "2026-01-02", 700);
    const zero = (await get("/api/stats/salary?month=2026-01")).json();
    expect([zero.salaryMinor, zero.salarySourceMonth, zero.remainderMinor, zero.overspentMinor]).toEqual([0, "2026-01", -1000, 1000]);
    // A later month carries the 0 forward and has no spending.
    const later = (await get("/api/stats/salary?month=2026-06")).json();
    expect([later.salaryMinor, later.salarySourceMonth, later.remainderMinor, later.overspentMinor, later.spendingByCategory]).toEqual([0, "2026-01", 0, 0, []]);
    expect((await get("/api/stats/salary?month=2026-13")).statusCode).toBe(400);
    expect((await get("/api/stats/salary?month=2026-01", null)).statusCode).toBe(401);
  });
});

describe("isolation between users", () => {
  it("never mixes data or leaks names across users on any endpoint", async () => {
    const { w, get } = await setup();
    seriesBasic(w);
    w.expense(A, YEMEK, "2025-12-10", 100);
    w.income(A, "2025-12", 1000);
    // Bob: same dates, other data, an income and an extra category.
    w.expense(B, B_YEMEK, "2026-01-01", 123_456);
    w.expense(B, B_YEMEK, "2025-12-10", 777);
    w.income(B, "2025-12", 888_888);

    const sA = (await get("/api/stats/series?from=2026-01-01&to=2026-01-03&groupBy=type")).json();
    expect(sA.totals).toEqual([1500, 0, 4250]);
    expect(JSON.stringify(sA)).not.toContain(B_YEMEK);
    const sB = (await get("/api/stats/series?from=2026-01-01&to=2026-01-03&groupBy=type", B)).json();
    expect(sB.totals).toEqual([123_456, 0, 0]);
    expect(sB.series.map((s: { id: string }) => s.id)).toEqual([B_YEMEK]);

    const foreign = await get(`/api/stats/series?from=2026-01-01&to=2026-01-03&groupBy=type&ids=${B_YEMEK}`);
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe("NOT_FOUND");
    expect((await get(`/api/stats/series?from=2026-01-01&to=2026-01-03&groupBy=category&ids=${B_FOOD}`)).statusCode).toBe(404);

    const cA = (await get("/api/stats/compare?month=2026-01&groupBy=type")).json();
    expect(cA.total.currentMinor).toBe(5750); // days 1..15: 1500 + 250 + 4000
    expect(cA.total.vsPreviousMonth.baseMinor).toBe(100);
    const cB = (await get("/api/stats/compare?month=2026-01&groupBy=type", B)).json();
    expect(cB.total.currentMinor).toBe(123_456);
    expect(cB.total.vsPreviousMonth.baseMinor).toBe(777);
    expect(cB.items.map((i: { id: string }) => i.id)).toEqual([B_YEMEK]);

    const salA = (await get("/api/stats/salary?month=2025-12")).json();
    expect([salA.salaryMinor, salA.spendingMinor]).toEqual([1000, 100]);
    const salB = (await get("/api/stats/salary?month=2025-12", B)).json();
    expect([salB.salaryMinor, salB.spendingMinor]).toEqual([888_888, 777]);
    expect(JSON.stringify(salA)).not.toContain(B_FOOD);
  });
});
