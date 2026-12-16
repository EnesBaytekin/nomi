import type { Expense } from "@nomi/shared";

export interface DayGroup {
  date: string;
  items: Expense[];
  /** Spending only (investment excluded). */
  spendingMinor: number;
  investmentMinor: number;
  /** False when more of this day may still be on a page that has not been loaded. */
  complete: boolean;
}

/**
 * Groups expenses (already sorted newest first) by local date. Investment amounts are summed separately.
 * When `hasMore` is true the last day may continue on the next page, so its totals are marked incomplete.
 */
export function groupByDay(expenses: readonly Expense[], isInvestment: (e: Expense) => boolean, hasMore: boolean): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const e of expenses) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== e.localDate) {
      g = { date: e.localDate, items: [], spendingMinor: 0, investmentMinor: 0, complete: true };
      groups.push(g);
    }
    g.items.push(e);
    if (isInvestment(e)) g.investmentMinor += e.amountMinor;
    else g.spendingMinor += e.amountMinor;
  }
  const last = groups[groups.length - 1];
  if (last && hasMore) last.complete = false;
  return groups;
}
