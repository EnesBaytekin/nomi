import { daysInMonth, parseLocalDate, parseMonth, weekStart } from "@nomi/shared";

export interface DaySeries {
  buckets: readonly string[];
  totals: readonly number[];
}

export interface MonthSummary {
  /** True when the selected month is the month of `today`. */
  isCurrent: boolean;
  todayMinor: number;
  weekMinor: number;
  monthMinor: number;
  /** Days the average is taken over: day-of-month so far for the current month, the month length otherwise. */
  daysCounted: number;
  dailyAverageMinor: number;
  /** Highest single day of the month, or null when no day has a positive net. */
  peak: { date: string; amountMinor: number } | null;
}

function sumWhere(s: DaySeries, pred: (date: string) => boolean): number {
  let t = 0;
  s.buckets.forEach((d, i) => {
    if (pred(d)) t += s.totals[i] ?? 0;
  });
  return t;
}

/** Summary figures from a day-bucket series (groupBy none). Days outside the series count 0. */
export function summarizeMonth(series: DaySeries, month: string, today: string): MonthSummary {
  const isCurrent = today.startsWith(month);
  const { year, month: m } = parseMonth(month);
  const daysCounted = isCurrent ? parseLocalDate(today).day : daysInMonth(year, m);
  const monthMinor = sumWhere(series, (d) => d.startsWith(month));
  const ws = weekStart(today);
  let peak: MonthSummary["peak"] = null;
  series.buckets.forEach((d, i) => {
    const v = series.totals[i] ?? 0;
    if (d.startsWith(month) && v > 0 && (!peak || v > peak.amountMinor)) peak = { date: d, amountMinor: v };
  });
  return {
    isCurrent,
    todayMinor: sumWhere(series, (d) => d === today),
    weekMinor: sumWhere(series, (d) => d >= ws && d <= today),
    monthMinor,
    daysCounted,
    dailyAverageMinor: daysCounted > 0 ? Math.round(monthMinor / daysCounted) : 0,
    peak,
  };
}
