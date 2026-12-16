import { fromDayNumber, monthStart, nextBucketStart, toDayNumber, weekStart, type Bucket } from "@nomi/shared";
import { niceTicks } from "../format";

/** Inclusive visible window in local dates. */
export interface View {
  from: string;
  to: string;
}

export const MIN_WINDOW_DAYS = 7;
export const DAY_LIMIT = 45;
export const WEEK_LIMIT = 270;

export function viewLength(view: View): number {
  return toDayNumber(view.to) - toDayNumber(view.from) + 1;
}

export function fullView(first: string, last: string): View {
  return { from: first, to: last };
}

function build(fromDn: number, len: number): View {
  return { from: fromDayNumber(fromDn), to: fromDayNumber(fromDn + len - 1) };
}

/**
 * Forces a window into [first, last]: length between min(7, history) and the whole history, start inside the
 * history. A history shorter than the window collapses to the whole history.
 */
export function clampView(view: View, first: string, last: string, minDays = MIN_WINDOW_DAYS): View {
  const firstDn = toDayNumber(first);
  const lastDn = toDayNumber(last);
  const total = lastDn - firstDn + 1;
  if (total <= 0) return { from: first, to: first };
  const min = Math.min(minDays, total);
  const len = Math.min(Math.max(toDayNumber(view.to) - toDayNumber(view.from) + 1, min), total);
  const from = Math.min(Math.max(toDayNumber(view.from), firstDn), lastDn - len + 1);
  return build(from, len);
}

/**
 * Scales the window length by `factor` (< 1 zooms in) keeping the day under `anchorFrac` (0 = left edge,
 * 1 = right edge of the plot) at `targetFrac` (defaults to the same place; differs while pinching with a moving
 * midpoint). A factor that would round to the same length still moves one day so button presses always act.
 */
export function zoomView(view: View, factor: number, anchorFrac: number, first: string, last: string, targetFrac = anchorFrac): View {
  const firstDn = toDayNumber(first);
  const total = toDayNumber(last) - firstDn + 1;
  const min = Math.min(MIN_WINDOW_DAYS, total);
  const len = viewLength(view);
  let next = Math.round(len * factor);
  if (factor < 1 && next >= len) next = len - 1;
  if (factor > 1 && next <= len) next = len + 1;
  next = Math.min(Math.max(next, min), total);
  const a = Math.min(Math.max(anchorFrac, 0), 1);
  const t = Math.min(Math.max(targetFrac, 0), 1);
  const anchorDay = toDayNumber(view.from) + a * len;
  return clampView(build(Math.round(anchorDay - t * next), next), first, last);
}

/** Moves the window by whole days, stopping at the history edges. */
export function panView(view: View, days: number, first: string, last: string): View {
  const len = viewLength(view);
  return clampView(build(toDayNumber(view.from) + Math.round(days), len), first, last);
}

export function sameView(a: View, b: View): boolean {
  return a.from === b.from && a.to === b.to;
}

/** Bucket size that follows the zoom: up to 45 days = day, up to 270 = week, above = month. */
export function chooseUnit(days: number): Bucket {
  return days <= DAY_LIMIT ? "day" : days <= WEEK_LIMIT ? "week" : "month";
}

/** prefix[i] = sum of amounts[0..i-1], so any day range sums in O(1). Amounts are integers (kuruş), sums stay exact. */
export function prefixSums(amounts: readonly number[]): number[] {
  const out = new Array<number>(amounts.length + 1);
  out[0] = 0;
  for (let i = 0; i < amounts.length; i++) out[i + 1] = (out[i] as number) + (amounts[i] ?? 0);
  return out;
}

/** Sum of days [fromDn, toDn] (day numbers) of a series whose index 0 is `firstDn`; days outside the data count 0. */
export function rangeSum(prefix: readonly number[], firstDn: number, fromDn: number, toDn: number): number {
  const n = prefix.length - 1;
  const a = Math.min(Math.max(fromDn - firstDn, 0), n);
  const b = Math.min(Math.max(toDn - firstDn + 1, 0), n);
  return b > a ? (prefix[b] as number) - (prefix[a] as number) : 0;
}

export interface TimeBucket {
  unit: Bucket;
  /** Calendar start and end of the bucket (a week or month may reach outside the history). */
  start: string;
  end: string;
  /** Same range limited to [firstDate, lastDate]; use these as a filter. */
  from: string;
  to: string;
  /** The bucket that contains lastDate and has not ended yet, so its total is still growing. */
  unfinished: boolean;
  /** Full total per series, in the order given. */
  values: number[];
}

function bucketStartOf(dn: number, unit: Bucket): string {
  const d = fromDayNumber(dn);
  return unit === "day" ? d : unit === "week" ? weekStart(d) : monthStart(d);
}

/**
 * Buckets overlapping [from, to] widened by `pad` buckets each side (kept inside the history), with the FULL total of
 * each bucket, not just the part inside the window.
 */
export function buildBuckets(opts: {
  prefixes: readonly (readonly number[])[];
  firstDate: string;
  lastDate: string;
  from: string;
  to: string;
  unit: Bucket;
  pad?: number;
}): TimeBucket[] {
  const { prefixes, firstDate, lastDate, unit, pad = 0 } = opts;
  const firstDn = toDayNumber(firstDate);
  const lastDn = toDayNumber(lastDate);
  const out: TimeBucket[] = [];
  if (lastDn < firstDn) return out;
  const fromDn = Math.max(toDayNumber(opts.from), firstDn);
  const toDn = Math.min(toDayNumber(opts.to), lastDn);
  if (toDn < fromDn) return out;
  let start = bucketStartOf(fromDn, unit);
  for (let i = 0; i < pad && toDayNumber(start) > firstDn; i++) start = bucketStartOf(toDayNumber(start) - 1, unit);
  let after = 0;
  while (toDayNumber(start) <= lastDn) {
    const startDn = toDayNumber(start);
    if (startDn > toDn && after++ >= pad) break;
    const next = nextBucketStart(start, unit);
    const endDn = toDayNumber(next) - 1;
    out.push({
      unit,
      start,
      end: fromDayNumber(endDn),
      from: fromDayNumber(Math.max(startDn, firstDn)),
      to: fromDayNumber(Math.min(endDn, lastDn)),
      unfinished: endDn > lastDn,
      values: prefixes.map((p) => rangeSum(p, firstDn, startDn, endDn)),
    });
    start = next;
  }
  return out;
}

export interface AxisScale {
  ticks: number[];
  min: number;
  max: number;
}

/**
 * Y axis with a zero line for negative, mixed and positive data (kuruş). For data >= 0 it is exactly `niceTicks`
 * (same step table and the same 20 lira floor); negative data uses the same steps mirrored below zero.
 */
export function niceAxis(minMinor: number, maxMinor: number, target = 4): AxisScale {
  const lo = Math.min(minMinor, 0);
  const hi = Math.max(maxMinor, 0);
  if (lo === 0) {
    const t = niceTicks(hi, target);
    return { ticks: t.ticks, min: 0, max: t.max };
  }
  if (hi === 0) {
    const t = niceTicks(-lo, target);
    return { ticks: t.ticks.map((x) => (x === 0 ? 0 : -x)).reverse(), min: -t.max, max: 0 };
  }
  // Mixed: pick the step for the whole span, then extend both sides to multiples of it.
  const span = niceTicks(hi - lo, target);
  const step = (span.ticks[1] as number) - (span.ticks[0] as number);
  const down = Math.ceil(-lo / step - 1e-9);
  const up = Math.ceil(hi / step - 1e-9);
  const ticks: number[] = [];
  for (let i = -down; i <= up; i++) ticks.push(i * step === 0 ? 0 : i * step);
  return { ticks, min: -down * step, max: up * step };
}
