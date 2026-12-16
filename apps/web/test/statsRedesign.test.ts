import type { CompareItem, CompareResponse, SalaryResponse } from "@nomi/shared";
import { describe, expect, it } from "vitest";
import { availableBases, barLabels, barPercent, changeWord, comparisonSentence, pairScale, rankChanges } from "../src/features/stats/compare";
import { shareLabel } from "../src/features/stats/format";
import { dailyAmounts, historyRange, matchingQuickRange, monthView, quickView } from "../src/features/stats/periods";
import { buildSalaryView, monthIncomeFigures } from "../src/features/stats/salary";

const cmp = (base: number, cur: number) => ({
  baseMinor: base,
  deltaMinor: cur - base,
  percent: base <= 0 ? null : Math.round(((cur - base) / base) * 1000) / 10,
  isNew: base === 0 && cur > 0,
});
const item = (name: string, cur: number, prev: number, avg = prev): CompareItem => ({
  id: name,
  name,
  color: "#123456",
  currentMinor: cur,
  vsPreviousMonth: cmp(prev, cur),
  vsAverage3Months: cmp(avg, cur),
});
const resp = (cur: number, prev: number, over: Partial<CompareResponse> = {}): CompareResponse => ({
  month: "2026-12",
  previousMonth: "2026-11",
  comparedDays: 16,
  averageMonths: 3,
  groupBy: "category",
  total: item("Toplam", cur, prev, 350_000),
  items: [],
  ...over,
});

describe("comparison sentence", () => {
  it("says it in one plain sentence, no second person", () => {
    const s = comparisonSentence(resp(420_000, 350_000), "previous", true);
    expect(s).toBe("Bu ayın ilk 16 gününde ₺4.200,00 harcandı. Kasım ayının ilk 16 gününde ₺3.500,00 idi: ₺700,00 daha fazla (%20).");
  });
  it("describes decreases, no change and a finished month", () => {
    expect(comparisonSentence(resp(280_000, 350_000), "previous", true)).toContain("₺700,00 daha az (%20)");
    expect(comparisonSentence(resp(350_000, 350_000), "previous", true)).toContain("değişmedi");
    const past = comparisonSentence(resp(420_000, 350_000, { month: "2026-10", previousMonth: "2026-09", comparedDays: 31 }), "previous", false);
    expect(past.startsWith("Ekim ayında ₺4.200,00 harcandı. Eylül ayında ₺3.500,00 idi")).toBe(true);
  });
  it("handles a new spend, nothing at all and a clamped previous month", () => {
    expect(comparisonSentence(resp(10_000, 0), "previous", true)).toContain("yeni harcama");
    expect(comparisonSentence(resp(0, 0), "previous", true)).toContain("net harcama ₺0,00");
    expect(comparisonSentence(resp(100, 200, { month: "2027-03", previousMonth: "2027-02", comparedDays: 30 }), "previous", true)).toContain("Şubat ayının tamamında");
  });
  it("words negative nets as refunds exceeding spending and omits a percent for a non-positive base", () => {
    const s = comparisonSentence(resp(-5_000, -2_000), "previous", true);
    expect(s).toContain("iadeler harcamaları ₺50,00 aştı");
    expect(s).toContain("net -₺20,00 idi");
    expect(s).not.toContain("%");
  });
  it("names the average basis", () => {
    expect(comparisonSentence(resp(420_000, 350_000), "average", true)).toContain("Önceki 3 ayın ilk 16 günlük ortalaması ₺3.500,00 idi");
    expect(barLabels(resp(1, 1), "average", true).base).toBe("Önceki 3 ayın ortalaması");
    expect(barLabels(resp(1, 1), "previous", true)).toEqual({ current: "Bu ay", base: "Geçen ay (Kasım)" });
  });
  it("offers the average only when an earlier month exists", () => {
    expect(availableBases(0)).toEqual(["previous"]);
    expect(availableBases(2)).toEqual(["previous", "average"]);
  });
});

describe("change ranking", () => {
  const items = [item("A", 300, 100), item("B", 100, 300), item("C", 50, 0), item("D", 0, 0), item("E", 80, 80), item("F", 0, 120)];
  it("sorts by size of change in either direction, unchanged last, empty rows dropped", () => {
    const names = rankChanges(items, "previous").map((r) => r.item.name);
    expect(names).toEqual(["A", "B", "F", "C", "E"]);
  });
  it("ranks against the average with its own base", () => {
    const rows = rankChanges([item("X", 100, 100, 400), item("Y", 100, 90, 100)], "average");
    expect(rows.map((r) => r.item.name)).toEqual(["X", "Y"]);
  });
  it("words each change", () => {
    expect(changeWord(cmp(10_000, 40_000))).toBe("₺300,00 fazla");
    expect(changeWord(cmp(50_000, 49_880))).toBe("₺1,20 az");
    expect(changeWord(cmp(0, 5))).toBe("yeni");
    expect(changeWord(cmp(7, 7))).toBe("değişmedi");
  });
  it("draws no bar for zero or negative amounts and shares one scale", () => {
    const rows = rankChanges([item("A", 400, 100), item("B", -50, 200)], "previous");
    const scale = pairScale(rows);
    expect(scale).toBe(400);
    expect(barPercent(-50, scale)).toBe(0);
    expect(barPercent(0, scale)).toBe(0);
    expect(barPercent(400, scale)).toBe(100);
    expect(barPercent(1, scale)).toBe(1.5);
    expect(pairScale([])).toBe(1);
  });
  it("does not report a share when the total is not positive", () => {
    expect(shareLabel(100, 0)).toBe("—");
    expect(shareLabel(100, -50)).toBe("—");
    expect(shareLabel(0, 100)).toBe("%0");
    expect(shareLabel(25, 100)).toBe("%25");
  });
});

describe("history windows", () => {
  it("is empty without entries and caps the range to what the server accepts", () => {
    expect(historyRange(null, "2026-12-16")).toBeNull();
    expect(historyRange("2026-12-16", "2026-12-16")).toEqual({ from: "2026-12-16", to: "2026-12-16" });
    expect(historyRange("2025-11-02", "2026-12-16")).toEqual({ from: "2025-11-02", to: "2026-12-16" });
    const r = historyRange("2000-01-01", "2026-12-16");
    expect(r?.to).toBe("2026-12-16");
    expect(r?.from).toBe("2016-12-09");
  });
  it("aligns a daily series to every day of the range", () => {
    expect(dailyAmounts(["2026-12-02", "2026-12-04"], [5, -3], "2026-12-01", "2026-12-05")).toEqual([0, 5, 0, -3, 0]);
    expect(dailyAmounts([], [], "2026-12-01", "2026-12-01")).toEqual([0]);
    expect(dailyAmounts(["2026-11-30", "2026-12-09"], [9, 9], "2026-12-01", "2026-12-02")).toEqual([0, 0]);
  });
  it("builds quick ranges ending today and recognises them", () => {
    expect(quickView("1m", "2025-01-01", "2026-12-16")).toEqual({ from: "2026-11-17", to: "2026-12-16" });
    expect(quickView("3m", "2026-12-01", "2026-12-16")).toEqual({ from: "2026-12-01", to: "2026-12-16" });
    expect(quickView("all", "2025-01-01", "2026-12-16")).toEqual({ from: "2025-01-01", to: "2026-12-16" });
    expect(matchingQuickRange(quickView("1y", "2020-01-01", "2026-12-16"), "2020-01-01", "2026-12-16")).toBe("1y");
    expect(matchingQuickRange({ from: "2026-12-01", to: "2026-12-02" }, "2020-01-01", "2026-12-16")).toBeNull();
  });
  it("starts the summary chart on the selected month", () => {
    expect(monthView("2026-10", "2025-01-01", "2026-12-16")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(monthView("2026-12", "2025-01-01", "2026-12-16")).toEqual({ from: "2026-12-01", to: "2026-12-16" });
    expect(monthView("2026-12", "2026-12-10", "2026-12-16")).toEqual({ from: "2026-12-10", to: "2026-12-16" });
    // a month before the history falls back to everything
    expect(monthView("2024-01", "2025-01-01", "2026-12-16")).toEqual({ from: "2025-01-01", to: "2026-12-16" });
  });
});

describe("salary view", () => {
  const cat = (id: string, name: string, kind: "spending" | "investment" | "income", amountMinor: number) => ({ categoryId: id, name, color: "#123456", kind, amountMinor });
  const base: SalaryResponse = {
    month: "2026-12",
    salaryMinor: 100_000,
    salarySourceMonth: "2026-12",
    spendingByCategory: [cat("c1", "Yeme İçme", "spending", 30_000)],
    investmentByCategory: [cat("c2", "Yatırım", "investment", 20_000)],
    incomeByCategory: [],
    spendingMinor: 30_000,
    investmentMinor: 20_000,
    extraIncomeMinor: 0,
    remainderMinor: 50_000,
    overspentMinor: 0,
  };
  it("adds a remainder segment when income exceeds usage", () => {
    const v = buildSalaryView(base);
    expect(v.state).toBe("ok");
    expect(v.segments.map((s) => [s.part, s.amountMinor])).toEqual([
      ["spending", 30_000],
      ["investment", 20_000],
      ["remainder", 50_000],
    ]);
    expect(v.scaleMinor).toBe(100_000);
    expect(v.incomeRows).toEqual([{ key: "salary", label: "Maaş", amountMinor: 100_000 }]);
  });
  it("adds extra income to the money available", () => {
    const v = buildSalaryView({ ...base, extraIncomeMinor: 25_000, incomeByCategory: [cat("g", "Gelir", "income", 25_000)], remainderMinor: 75_000 });
    expect(v.totalIncomeMinor).toBe(125_000);
    expect(v.scaleMinor).toBe(125_000);
    expect(v.incomeRows.map((r) => r.label)).toEqual(["Maaş", "Ek gelir"]);
    expect(monthIncomeFigures({ salaryMinor: 100_000, extraIncomeMinor: 25_000, remainderMinor: 75_000, overspentMinor: 0 })).toEqual({
      incomeMinor: 125_000,
      remainderMinor: 75_000,
      overspentMinor: 0,
    });
  });
  it("works with extra income and no salary", () => {
    const v = buildSalaryView({ ...base, salaryMinor: null, salarySourceMonth: null, extraIncomeMinor: 80_000, incomeByCategory: [cat("g", "Gelir", "income", 80_000)], remainderMinor: 30_000 });
    expect(v.state).toBe("ok");
    expect(v.totalIncomeMinor).toBe(80_000);
    expect(v.incomeRows.map((r) => r.label)).toEqual(["Ek gelir"]);
    expect(v.segments.at(-1)).toMatchObject({ part: "remainder", amountMinor: 30_000 });
  });
  it("handles overspending: no remainder, the available money marked on the bar", () => {
    const v = buildSalaryView({ ...base, salaryMinor: 40_000, remainderMinor: -10_000, overspentMinor: 10_000 });
    expect(v.state).toBe("over");
    expect(v.segments.some((s) => s.part === "remainder")).toBe(false);
    expect(v.scaleMinor).toBe(50_000);
    expect(v.incomeMark).toBeCloseTo(0.8);
    expect(v.overspentMinor).toBe(10_000);
  });
  it("handles a missing salary without extra income", () => {
    const v = buildSalaryView({ ...base, salaryMinor: null, salarySourceMonth: null, remainderMinor: null });
    expect(v.state).toBe("no-income");
    expect(v.scaleMinor).toBe(50_000);
    expect(v.segments).toHaveLength(2);
    expect(v.incomeRows).toEqual([]);
    expect(monthIncomeFigures({ salaryMinor: null, extraIncomeMinor: 0, remainderMinor: null, overspentMinor: 0 })).toBeNull();
  });
  it("lists negative categories as credits instead of bars and keeps the bar consistent", () => {
    // salary 1000, food 300, refunds exceeded clothing by 120 -> net spending 180, remainder 820
    const v = buildSalaryView({
      ...base,
      investmentByCategory: [],
      spendingByCategory: [cat("c1", "Yeme İçme", "spending", 30_000), cat("c3", "Giyim", "spending", -12_000)],
      spendingMinor: 18_000,
      investmentMinor: 0,
      remainderMinor: 82_000,
    });
    expect(v.segments.map((s) => [s.label, s.amountMinor])).toEqual([
      ["Yeme İçme", 30_000],
      ["Kalan", 82_000],
    ]);
    expect(v.credits).toEqual([{ key: "s-c3", label: "Giyim", color: "#123456", amountMinor: 12_000, part: "spending" }]);
    expect(v.creditsMinor).toBe(12_000);
    expect(v.segments.every((s) => s.amountMinor > 0)).toBe(true);
    expect(v.scaleMinor).toBe(112_000);
  });
  it("copes with only credits and no spending", () => {
    const v = buildSalaryView({
      ...base,
      investmentByCategory: [],
      spendingByCategory: [cat("c3", "Giyim", "spending", -5_000)],
      spendingMinor: -5_000,
      investmentMinor: 0,
      remainderMinor: 105_000,
    });
    expect(v.segments.map((s) => s.part)).toEqual(["remainder"]);
    expect(v.credits).toHaveLength(1);
  });
});
