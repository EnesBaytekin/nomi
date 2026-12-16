import type { Expense } from "@nomi/shared";
import { describe, expect, it } from "vitest";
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
import { addSelected, removeSelected } from "../src/features/stats/seriesColors";
import { summarizeMonth } from "../src/features/stats/summary";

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
