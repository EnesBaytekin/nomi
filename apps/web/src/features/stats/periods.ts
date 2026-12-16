import { addDays, diffDays, monthEnd, monthStart, toDayNumber, type MonthString } from "@nomi/shared";
import type { View } from "./timechart/timeMath";

/** Longest range the series endpoint accepts, in days. */
export const HISTORY_MAX_DAYS = 3660;

export interface HistoryRange {
  from: string;
  to: string;
}

/**
 * The one daily range every chart is drawn from: first entry .. today, but never longer than the server allows.
 * null when the user has no entries at all.
 */
export function historyRange(firstDate: string | null, today: string): HistoryRange | null {
  if (firstDate === null) return null;
  const to = today > firstDate ? today : firstDate;
  const oldest = addDays(to, -(HISTORY_MAX_DAYS - 1));
  return { from: firstDate > oldest ? firstDate : oldest, to };
}

/** Aligns a day-bucket series to every day of [from, to]: missing days count 0, days outside are ignored. */
export function dailyAmounts(buckets: readonly string[], amounts: readonly number[], from: string, to: string): number[] {
  const n = Math.max(diffDays(from, to) + 1, 0);
  const out = new Array<number>(n).fill(0);
  const base = toDayNumber(from);
  buckets.forEach((d, i) => {
    const k = toDayNumber(d) - base;
    if (k >= 0 && k < n) out[k] = amounts[i] ?? 0;
  });
  return out;
}

export type QuickRangeId = "1m" | "3m" | "1y" | "all";

export const QUICK_RANGES: readonly { id: QuickRangeId; label: string; days: number | null }[] = [
  { id: "1m", label: "1 ay", days: 30 },
  { id: "3m", label: "3 ay", days: 90 },
  { id: "1y", label: "1 yıl", days: 365 },
  { id: "all", label: "Tümü", days: null },
];

/** The window a quick-range button sets: the last N days up to `last`, or the whole history. */
export function quickView(id: QuickRangeId, first: string, last: string): View {
  const days = QUICK_RANGES.find((r) => r.id === id)?.days ?? null;
  if (days === null) return { from: first, to: last };
  const from = addDays(last, -(days - 1));
  return { from: from > first ? from : first, to: last };
}

/** Which quick range the current window equals, if any (so its button can show as pressed). */
export function matchingQuickRange(view: View, first: string, last: string): QuickRangeId | null {
  for (const r of QUICK_RANGES) {
    const v = quickView(r.id, first, last);
    if (v.from === view.from && v.to === view.to) return r.id;
  }
  return null;
}

/** The selected month as a chart window: the whole month, or up to `last` for the running month. */
export function monthView(month: MonthString, first: string, last: string): View {
  const from = monthStart(month) > first ? monthStart(month) : first;
  const end = monthEnd(month);
  const to = end < last ? end : last;
  return to < from ? { from: first, to: last } : { from, to };
}
