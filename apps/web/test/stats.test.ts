import type { CompareItem, Expense, SalaryResponse } from "@nomi/shared";
import { describe, expect, it } from "vitest";
import { averageLabel, comparedPeriodText, rankItems } from "../src/features/stats/compare";
import {
  axisDateLabel,
  bucketLabel,
  compactMinor,
  dayLabel,
  formatPercent,
  formatTime,
  localToInstant,
  monthLabel,
  niceTicks,
} from "../src/features/stats/format";
import { groupByDay } from "../src/features/stats/groupExpenses";
import { allowedBuckets, partialBuckets, rangeForPreset, tickInterval } from "../src/features/stats/periods";
import { buildSalaryView } from "../src/features/stats/salary";
import { addSelected, removeSelected } from "../src/features/stats/seriesColors";
import { summarizeMonth, summaryRange } from "../src/features/stats/summary";

const cmp = (base: number, cur: number) => ({
  baseMinor: base,
  deltaMinor: cur - base,
  percent: base === 0 ? null : Math.round(((cur - base) / base) * 1000) / 10,
  isNew: base === 0 && cur > 0,
});
const item = (name: string, cur: number, prev: number, avg: number): CompareItem => ({
  id: name,
  name,
  color: "#123456",
  currentMinor: cur,
  vsPreviousMonth: cmp(prev, cur),
  vsAverage3Months: cmp(avg, cur),
});

describe("format", () => {
  it("uses Turkish month and day names", () => {
    expect(monthLabel("2026-12")).toBe("Aralık 2026");
    expect(dayLabel("2026-12-16")).toBe("16 Aralık Çarşamba");
    expect(bucketLabel("2026-12-14", "week")).toBe("14–20 Ara haftası");
    expect(bucketLabel("2026-12-28", "week", true)).toBe("28 Ara–3 Oca 2027 haftası");
    expect(axisDateLabel("2026-12-16", "day")).toBe("16");
    expect(axisDateLabel("2026-12-16", "day", true)).toBe("16 Ara");
    expect(axisDateLabel("2027-01-01", "month")).toBe("Oca 27");
  });
  it("compacts axis amounts", () => {
    expect(compactMinor(95_000)).toBe("950");
    expect(compactMinor(150_000)).toBe("1,5 B");
    expect(compactMinor(250_000_000)).toBe("2,5 Mn");
    expect(compactMinor(0)).toBe("0");
  });
  it("formats percent", () => {
    expect(formatPercent(12.5, true)).toBe("+%12,5");
    expect(formatPercent(-8)).toBe("-%8");
  });
  it("builds round ticks that cover the max", () => {
    const { ticks, max } = niceTicks(381_000);
    expect(ticks).toEqual([0, 100_000, 200_000, 300_000, 400_000]);
    expect(max).toBe(400_000);
    expect(niceTicks(0).ticks.length).toBeGreaterThan(1);
  });
  it("converts local date and time to an instant in the user's zone", () => {
    const ms = localToInstant("2026-12-16", "08:40", "Europe/Istanbul");
    expect(new Date(ms).toISOString()).toBe("2026-12-16T05:40:00.000Z");
    expect(formatTime(ms, "Europe/Istanbul")).toBe("08:40");
    // New York in winter is UTC-5
    expect(new Date(localToInstant("2026-01-10", "23:30", "America/New_York")).toISOString()).toBe("2026-01-11T04:30:00.000Z");
  });
});

describe("periods", () => {
  it("builds ranges ending today, weeks starting Monday", () => {
    expect(rangeForPreset("14d", "2026-12-16")).toEqual({ from: "2026-12-03", to: "2026-12-16" });
    // 2026-12-16 is a Wednesday; its week starts 2026-12-14; 11 earlier weeks
    expect(rangeForPreset("12w", "2026-12-16").from).toBe("2026-09-28");
    expect(rangeForPreset("6m", "2026-12-16").from).toBe("2026-07-01");
    expect(rangeForPreset("year", "2026-12-16").from).toBe("2026-01-01");
  });
  it("only offers readable bucket sizes", () => {
    expect(allowedBuckets("2026-12-03", "2026-12-16")).toEqual(["day", "week"]);
    expect(allowedBuckets("2026-01-01", "2026-12-16")).toEqual(["week", "month"]);
  });
  it("flags partial first and last buckets", () => {
    const b = ["2026-09-28", "2026-10-05", "2026-12-14"];
    expect(partialBuckets(b, "week", "2026-10-01", "2026-12-16")).toEqual({ first: true, last: true });
    expect(partialBuckets(["2026-12-14"], "week", "2026-12-14", "2026-12-20")).toEqual({ first: false, last: false });
    expect(partialBuckets(["2026-12-01"], "day", "2026-12-03", "2026-12-10")).toEqual({ first: false, last: false });
  });
  it("thins ticks", () => {
    expect(tickInterval(12, 6)).toBe(1);
    expect(tickInterval(5, 6)).toBe(0);
  });
});

describe("summary", () => {
  const buckets = ["2026-11-30", "2026-12-01", "2026-12-14", "2026-12-15", "2026-12-16"];
  const totals = [500, 1000, 200, 300, 400];
  it("sums today, week, month and the daily average for the current month", () => {
    const s = summarizeMonth({ buckets, totals }, "2026-12", "2026-12-16");
    expect(s).toMatchObject({ isCurrent: true, todayMinor: 400, weekMinor: 900, monthMinor: 1900, daysCounted: 16 });
    expect(s.dailyAverageMinor).toBe(119);
    expect(s.peak).toEqual({ date: "2026-12-01", amountMinor: 1000 });
  });
  it("averages a finished month over its full length", () => {
    const s = summarizeMonth({ buckets: ["2026-11-02"], totals: [3000] }, "2026-11", "2026-12-16");
    expect(s.isCurrent).toBe(false);
    expect(s.daysCounted).toBe(30);
    expect(s.dailyAverageMinor).toBe(100);
  });
  it("requests the week too when it starts before the month", () => {
    expect(summaryRange("2026-12", "2026-12-02")).toEqual({ from: "2026-11-30", to: "2026-12-02" });
    expect(summaryRange("2026-12", "2026-12-16")).toEqual({ from: "2026-12-01", to: "2026-12-16" });
    expect(summaryRange("2026-02", "2026-12-16")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });
});

describe("compare ranking", () => {
  const items = [item("A", 300, 100, 150), item("B", 100, 300, 100), item("C", 50, 0, 0), item("D", 0, 0, 0), item("E", 80, 80, 90)];
  it("ranks increases and decreases against the previous month", () => {
    const r = rankItems(items, "previous");
    expect(r.increases.map((x) => x.item.name)).toEqual(["A", "C"]);
    expect(r.decreases.map((x) => x.item.name)).toEqual(["B"]);
    expect(r.unchanged).toBe(1);
    expect(r.increases[1]?.cmp.isNew).toBe(true);
  });
  it("ranks against the average with its own deltas", () => {
    const r = rankItems(items, "average");
    expect(r.increases.map((x) => x.item.name)).toEqual(["A", "C"]);
    expect(r.decreases.map((x) => x.item.name)).toEqual(["E"]);
    expect(r.unchanged).toBe(1);
  });
  it("labels the average honestly and hides it at zero months", () => {
    expect(averageLabel(2)).toBe("son 2 ayın ortalaması");
    expect(averageLabel(3)).toBe("son 3 ayın ortalaması");
    expect(averageLabel(0)).toBeNull();
  });
  it("says which days are compared", () => {
    const r = { month: "2026-12", previousMonth: "2026-11", comparedDays: 16 };
    expect(comparedPeriodText(r, true)).toContain("1 Aralık – 16 Aralık ile 1 Kasım – 16 Kasım");
    expect(comparedPeriodText({ ...r, month: "2026-11", previousMonth: "2026-10", comparedDays: 30 }, false)).toContain("tamamı");
  });
});

describe("series selection", () => {
  it("keeps colours stable and caps at five", () => {
    let s = addSelected([], "a");
    s = addSelected(s, "b");
    s = addSelected(s, "c");
    s = removeSelected(s, "b");
    s = addSelected(s, "d");
    expect(s).toEqual([
      { id: "a", slot: 0 },
      { id: "c", slot: 2 },
      { id: "d", slot: 1 },
    ]);
    s = addSelected(addSelected(s, "e"), "f");
    expect(s).toHaveLength(5);
    expect(addSelected(s, "g")).toHaveLength(5);
  });
});

describe("groupByDay", () => {
  const e = (id: string, date: string, amount: number, typeId = "t"): Expense => ({
    id,
    typeId,
    amountMinor: amount,
    direction: "expense",
    occurredAt: 0,
    localDate: date,
    note: null,
    createdAt: 0,
    updatedAt: 0,
  });
  const list = [e("1", "2026-12-16", 100), e("2", "2026-12-16", 5000, "inv"), e("3", "2026-12-15", 300), e("4", "2026-12-15", 50)];
  it("totals per day and keeps investment apart", () => {
    const g = groupByDay(list, (x) => x.typeId === "inv", false);
    expect(g.map((x) => [x.date, x.spendingMinor, x.investmentMinor, x.complete])).toEqual([
      ["2026-12-16", 100, 5000, true],
      ["2026-12-15", 350, 0, true],
    ]);
  });
  it("marks the last day incomplete while more pages exist", () => {
    const g = groupByDay(list, () => false, true);
    expect(g.map((x) => x.complete)).toEqual([true, false]);
  });
  it("handles an empty list", () => {
    expect(groupByDay([], () => false, true)).toEqual([]);
  });
});

describe("salary view", () => {
  const base: SalaryResponse = {
    month: "2026-12",
    salaryMinor: 100_000,
    salarySourceMonth: "2026-12",
    spendingByCategory: [{ categoryId: "c1", name: "Yeme İçme", color: "#f00", kind: "spending", amountMinor: 30_000 }],
    investmentByCategory: [{ categoryId: "c2", name: "Yatırım", color: "#0f0", kind: "investment", amountMinor: 20_000 }],
    spendingMinor: 30_000,
    investmentMinor: 20_000,
    incomeByCategory: [],
    extraIncomeMinor: 0,
    remainderMinor: 50_000,
    overspentMinor: 0,
  };
  it("adds a remainder segment when salary exceeds usage", () => {
    const v = buildSalaryView(base);
    expect(v.state).toBe("ok");
    expect(v.segments.map((s) => [s.part, s.amountMinor])).toEqual([
      ["spending", 30_000],
      ["investment", 20_000],
      ["remainder", 50_000],
    ]);
    expect(v.scaleMinor).toBe(100_000);
    expect(v.carriedFrom).toBeNull();
  });
  it("handles overspending: no remainder, salary marked on the bar", () => {
    const v = buildSalaryView({ ...base, salaryMinor: 40_000, remainderMinor: -10_000, overspentMinor: 10_000 });
    expect(v.state).toBe("over");
    expect(v.segments.some((s) => s.part === "remainder")).toBe(false);
    expect(v.scaleMinor).toBe(50_000);
    expect(v.salaryMark).toBeCloseTo(0.8);
  });
  it("handles a missing salary", () => {
    const v = buildSalaryView({ ...base, salaryMinor: null, salarySourceMonth: null, remainderMinor: null });
    expect(v.state).toBe("no-salary");
    expect(v.scaleMinor).toBe(50_000);
    expect(v.segments).toHaveLength(2);
  });
  it("reports a carried-forward salary", () => {
    expect(buildSalaryView({ ...base, salarySourceMonth: "2026-10" }).carriedFrom).toBe("2026-10");
  });
});
