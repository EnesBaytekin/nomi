import { addDays } from "@nomi/shared";
import { describe, expect, it } from "vitest";
import { niceTicks } from "../src/features/stats/format";
import { captionText, rangeText } from "../src/features/stats/timechart/labels";
import {
  buildBuckets,
  chooseUnit,
  clampView,
  niceAxis,
  panView,
  prefixSums,
  rangeSum,
  viewLength,
  zoomView,
} from "../src/features/stats/timechart/timeMath";

const FIRST = "2026-01-01";
const LAST = "2026-12-16";

describe("clampView", () => {
  it("keeps a valid window and forces it inside the history", () => {
    expect(clampView({ from: "2026-03-01", to: "2026-03-31" }, FIRST, LAST)).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    expect(clampView({ from: "2025-12-20", to: "2026-01-10" }, FIRST, LAST)).toEqual({ from: "2026-01-01", to: "2026-01-22" });
    expect(clampView({ from: "2026-12-01", to: "2027-01-10" }, FIRST, LAST).to).toBe(LAST);
  });
  it("enforces the 7 day minimum and the whole-history maximum", () => {
    expect(viewLength(clampView({ from: "2026-03-01", to: "2026-03-02" }, FIRST, LAST))).toBe(7);
    expect(clampView({ from: "2020-01-01", to: "2030-01-01" }, FIRST, LAST)).toEqual({ from: FIRST, to: LAST });
  });
  it("shows all history when it is shorter than the minimum or the view", () => {
    expect(clampView({ from: "2026-12-10", to: "2026-12-12" }, "2026-12-14", "2026-12-16")).toEqual({ from: "2026-12-14", to: "2026-12-16" });
    expect(clampView({ from: "2026-11-01", to: "2026-12-30" }, "2026-12-01", "2026-12-16")).toEqual({ from: "2026-12-01", to: "2026-12-16" });
  });
});

describe("zoomView", () => {
  const v = { from: "2026-06-01", to: "2026-06-30" }; // 30 days
  it("keeps the anchor day fixed", () => {
    const left = zoomView(v, 0.5, 0, FIRST, LAST);
    expect(left.from).toBe("2026-06-01");
    expect(viewLength(left)).toBe(15);
    const right = zoomView(v, 0.5, 1, FIRST, LAST);
    expect(right.to).toBe("2026-06-30");
    const mid = zoomView(v, 0.5, 0.5, FIRST, LAST);
    expect(mid).toEqual({ from: "2026-06-09", to: "2026-06-23" });
  });
  it("zooms out around the anchor and clamps at the history", () => {
    expect(viewLength(zoomView(v, 2, 0.5, FIRST, LAST))).toBe(60);
    expect(zoomView({ from: "2026-01-01", to: "2026-01-30" }, 4, 0.5, FIRST, LAST).from).toBe(FIRST);
    expect(zoomView(v, 100, 0.5, FIRST, LAST)).toEqual({ from: FIRST, to: LAST });
  });
  it("stops at the minimum window and always moves for small factors", () => {
    expect(viewLength(zoomView(v, 0.001, 0.5, FIRST, LAST))).toBe(7);
    expect(viewLength(zoomView(v, 0.99, 0.5, FIRST, LAST))).toBe(29);
    expect(viewLength(zoomView(v, 1.01, 0.5, FIRST, LAST))).toBe(31);
  });
  it("moves the target fraction for a pinch with a travelling midpoint", () => {
    const z = zoomView(v, 0.5, 0.5, FIRST, LAST, 0.25);
    expect(z).toEqual({ from: "2026-06-12", to: "2026-06-26" });
  });
});

describe("panView", () => {
  const v = { from: "2026-06-01", to: "2026-06-30" };
  it("moves by days and keeps the length", () => {
    expect(panView(v, 10, FIRST, LAST)).toEqual({ from: "2026-06-11", to: "2026-07-10" });
    expect(panView(v, -10, FIRST, LAST)).toEqual({ from: "2026-05-22", to: "2026-06-20" });
  });
  it("stops at both ends", () => {
    expect(panView(v, -1000, FIRST, LAST)).toEqual({ from: FIRST, to: "2026-01-30" });
    expect(panView(v, 1000, FIRST, LAST)).toEqual({ from: "2026-11-17", to: LAST });
  });
});

describe("chooseUnit", () => {
  it("switches at 45 and 270 days", () => {
    expect([7, 45].map(chooseUnit)).toEqual(["day", "day"]);
    expect([46, 270].map(chooseUnit)).toEqual(["week", "week"]);
    expect([271, 3660].map(chooseUnit)).toEqual(["month", "month"]);
  });
});

describe("buildBuckets", () => {
  const daily = (first: string, n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));

  it("keeps day buckets as they are", () => {
    const amounts = daily(FIRST, 350, (i) => i);
    const b = buildBuckets({ prefixes: [prefixSums(amounts)], firstDate: FIRST, lastDate: LAST, from: "2026-02-01", to: "2026-02-03", unit: "day" });
    expect(b.map((x) => [x.start, x.values[0]])).toEqual([
      ["2026-02-01", 31],
      ["2026-02-02", 32],
      ["2026-02-03", 33],
    ]);
  });

  it("gives week buckets (Monday start) their FULL total when the window cuts them", () => {
    const amounts = daily(FIRST, 350, () => 100);
    // 2026-03-04 is a Wednesday; its week is Mon 02-Mar .. Sun 08-Mar.
    const b = buildBuckets({ prefixes: [prefixSums(amounts)], firstDate: FIRST, lastDate: LAST, from: "2026-03-04", to: "2026-03-10", unit: "week" });
    expect(b.map((x) => x.start)).toEqual(["2026-03-02", "2026-03-09"]);
    expect(b.map((x) => x.values[0])).toEqual([700, 700]);
    expect(b[0]).toMatchObject({ start: "2026-03-02", end: "2026-03-08", from: "2026-03-02", to: "2026-03-08", unfinished: false });
  });

  it("sums negative amounts and nets refunds", () => {
    const amounts = daily(FIRST, 350, (i) => (i % 2 === 0 ? 5000 : -7000));
    const b = buildBuckets({ prefixes: [prefixSums(amounts)], firstDate: FIRST, lastDate: LAST, from: "2026-02-01", to: "2026-02-28", unit: "month" });
    expect(b).toHaveLength(1);
    // 28 days of February starting at index 31 (odd) -> 14 x -7000 + 14 x 5000
    expect(b[0]?.values[0]).toBe(14 * -7000 + 14 * 5000);
  });

  it("handles month buckets across a year boundary and the unfinished current month", () => {
    const first = "2025-11-15";
    const last = "2026-01-10";
    const n = 57; // 2025-11-15 .. 2026-01-10
    const amounts = daily(first, n, () => 10);
    const b = buildBuckets({ prefixes: [prefixSums(amounts)], firstDate: first, lastDate: last, from: "2025-12-20", to: "2026-01-10", unit: "month" });
    expect(b.map((x) => [x.start, x.values[0], x.unfinished])).toEqual([
      ["2025-12-01", 310, false],
      ["2026-01-01", 100, true],
    ]);
    // November is cut by the start of history: only 16 days exist.
    const all = buildBuckets({ prefixes: [prefixSums(amounts)], firstDate: first, lastDate: last, from: first, to: last, unit: "month" });
    expect(all[0]).toMatchObject({ start: "2025-11-01", from: first, values: [160] });
  });

  it("week across the year boundary and the unfinished current week", () => {
    const first = "2025-12-20";
    const last = "2026-01-02"; // Friday
    const amounts = daily(first, 14, (i) => i + 1);
    const b = buildBuckets({ prefixes: [prefixSums(amounts)], firstDate: first, lastDate: last, from: first, to: last, unit: "week" });
    expect(b.map((x) => x.start)).toEqual(["2025-12-15", "2025-12-22", "2025-12-29"]);
    expect(b[1]?.values[0]).toBe(3 + 4 + 5 + 6 + 7 + 8 + 9);
    expect(b[2]).toMatchObject({ end: "2026-01-04", to: last, unfinished: true, values: [10 + 11 + 12 + 13 + 14] });
  });

  it("aggregates several series and pads neighbours for lines", () => {
    const a = prefixSums(daily(FIRST, 350, () => 1));
    const c = prefixSums(daily(FIRST, 350, () => -2));
    const b = buildBuckets({ prefixes: [a, c], firstDate: FIRST, lastDate: LAST, from: "2026-03-09", to: "2026-03-15", unit: "week", pad: 1 });
    expect(b.map((x) => x.start)).toEqual(["2026-03-02", "2026-03-09", "2026-03-16"]);
    expect(b[1]?.values).toEqual([7, -14]);
  });

  it("handles a full 3660 day x 5 series history quickly", () => {
    const last = "2036-01-01";
    const series = Array.from({ length: 5 }, (_, s) => prefixSums(daily(FIRST, 3660, (i) => ((i * 7 + s) % 13) - 4)));
    const t = performance.now();
    const b = buildBuckets({ prefixes: series, firstDate: FIRST, lastDate: addDays(FIRST, 3659), from: FIRST, to: last, unit: "month" });
    expect(b.length).toBeGreaterThan(100);
    expect(performance.now() - t).toBeLessThan(200);
  });
});

describe("rangeSum", () => {
  it("clips to the data", () => {
    const p = prefixSums([1, 2, 3]);
    expect(rangeSum(p, 100, 99, 101)).toBe(3);
    expect(rangeSum(p, 100, 50, 60)).toBe(0);
    expect(rangeSum(p, 100, 102, 200)).toBe(3);
  });
});

describe("niceAxis", () => {
  it("equals niceTicks for non-negative data", () => {
    for (const max of [0, 500, 2000, 12345, 987654]) {
      const a = niceAxis(0, max);
      const t = niceTicks(max);
      expect(a.ticks).toEqual(t.ticks);
      expect(a.max).toBe(t.max);
      expect(a.min).toBe(0);
    }
  });
  it("mirrors for all-negative data and includes zero", () => {
    const a = niceAxis(-123456, -100);
    expect(a.max).toBe(0);
    expect(a.ticks.at(-1)).toBe(0);
    expect(a.min).toBeLessThanOrEqual(-123456);
    expect(a.ticks).toEqual([...a.ticks].sort((x, y) => x - y));
  });
  it("extends both sides for mixed data with evenly spaced ticks through zero", () => {
    const a = niceAxis(-30000, 100000);
    expect(a.ticks).toContain(0);
    expect(a.min).toBeLessThanOrEqual(-30000);
    expect(a.max).toBeGreaterThanOrEqual(100000);
    const steps = new Set(a.ticks.slice(1).map((t, i) => t - (a.ticks[i] as number)));
    expect(steps.size).toBe(1);
    expect(a.ticks[0]).toBe(a.min);
    expect(a.ticks.at(-1)).toBe(a.max);
  });
  it("keeps a floor for tiny negative or mixed values", () => {
    expect(niceAxis(-50, -10).min).toBeLessThan(0);
    const m = niceAxis(-50, 50);
    expect(m.ticks).toContain(0);
    expect(m.max).toBeGreaterThan(0);
  });
});

describe("labels", () => {
  it("formats the caption", () => {
    expect(captionText("day", "2026-12-01", "2026-12-16")).toBe("Günlük · 1–16 Aralık 2026");
    expect(captionText("week", "2026-10-05", "2026-12-16")).toBe("Haftalık · 5 Eki – 16 Ara 2026");
    expect(rangeText("2025-12-16", "2026-12-16")).toBe("16 Ara 2025 – 16 Ara 2026");
    expect(rangeText("2026-12-16", "2026-12-16")).toBe("16 Aralık 2026");
  });
});
