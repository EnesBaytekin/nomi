import { localDateForInstant, type CategoryKind, type Expense } from "@nomi/shared";
import type { OutboxItem } from "../../lib/outbox";
import type { HistoryFilters } from "./filters";

/** A saved entry, or an unsent outbox create shown next to them. */
export interface HistoryEntry extends Expense {
  unsent?: "pending" | "failed";
}

export interface DayGroup {
  date: string;
  items: HistoryEntry[];
  /** Spending-kind types: expenses minus refunds (negative when refunds exceed spending). */
  spendingNetMinor: number;
  /** Investment-kind types: invested minus withdrawn. */
  investmentNetMinor: number;
  /** Income-kind types: income minus expenses. */
  incomeNetMinor: number;
  /** False when more of this day may still be on a page that has not been loaded. */
  complete: boolean;
}

/** Natural-sign contribution of one entry: expenses count positive, income negative. */
export function naturalMinor(e: Pick<Expense, "direction" | "amountMinor">): number {
  return e.direction === "income" ? -e.amountMinor : e.amountMinor;
}

/**
 * Groups entries (already sorted newest first) by local date and nets each day per category kind
 * (spending and investment: expense minus income; income kind: income minus expense).
 * When `hasMore` is true the last day may continue on the next page, so its totals are marked incomplete.
 */
export function groupByDay(
  entries: readonly HistoryEntry[],
  kindOf: (e: HistoryEntry) => CategoryKind,
  hasMore: boolean,
): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const e of entries) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== e.localDate) {
      g = { date: e.localDate, items: [], spendingNetMinor: 0, investmentNetMinor: 0, incomeNetMinor: 0, complete: true };
      groups.push(g);
    }
    g.items.push(e);
    const kind = kindOf(e);
    if (kind === "investment") g.investmentNetMinor += naturalMinor(e);
    else if (kind === "income") g.incomeNetMinor -= naturalMinor(e);
    else g.spendingNetMinor += naturalMinor(e);
  }
  const last = groups[groups.length - 1];
  if (last && hasMore) last.complete = false;
  return groups;
}

/**
 * Merges unsent outbox creates into the loaded server entries (newest first) and hides entries with a queued
 * DELETE. Items already on the server (same id) are not shown twice; items outside the filters are skipped; while
 * more pages exist, an unsent item older than the last loaded entry is left out until its page is loaded.
 */
export function mergeUnsent(
  server: readonly Expense[],
  outbox: readonly OutboxItem[],
  filters: HistoryFilters,
  timeZone: string,
  categoryIdOf: (typeId: string) => string | undefined,
  hasMore: boolean,
): HistoryEntry[] {
  const deleted = new Set(outbox.filter((i) => i.kind === "delete").map((i) => i.expenseId));
  const seen = new Set(server.map((e) => e.id));
  const out: HistoryEntry[] = server.filter((e) => !deleted.has(e.id));
  const oldest = server[server.length - 1]?.occurredAt ?? null;
  const extra: HistoryEntry[] = [];
  for (const i of outbox) {
    const p = i.payload;
    if (i.kind !== "create" || !p || seen.has(i.expenseId) || deleted.has(i.expenseId)) continue;
    const direction = p.direction ?? "expense";
    const localDate = localDateForInstant(p.occurredAt, timeZone);
    if (filters.from && localDate < filters.from) continue;
    if (filters.to && localDate > filters.to) continue;
    if (filters.direction && filters.direction !== direction) continue;
    if (filters.typeIds.length || filters.categoryIds.length) {
      const catId = categoryIdOf(p.typeId);
      const byType = filters.typeIds.includes(p.typeId);
      const byCat = catId !== undefined && filters.categoryIds.includes(catId);
      if (!byType && !byCat) continue;
    }
    if (hasMore && oldest !== null && p.occurredAt < oldest) continue;
    extra.push({
      id: i.expenseId,
      typeId: p.typeId,
      amountMinor: p.amountMinor,
      direction,
      occurredAt: p.occurredAt,
      localDate,
      note: p.note ? p.note : null,
      createdAt: i.createdAt,
      updatedAt: i.createdAt,
      unsent: i.state === "failed" ? "failed" : "pending",
    });
  }
  return [...out, ...extra].sort((a, b) => b.occurredAt - a.occurredAt || (a.id < b.id ? 1 : -1));
}
