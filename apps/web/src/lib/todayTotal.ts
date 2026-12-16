import { localDateForInstant, type CategoryKind, type Direction } from "@nomi/shared";
import type { OutboxItem } from "./outbox";

interface TodayEntry {
  id: string;
  typeId: string;
  amountMinor: number;
  /** Missing = expense (outbox items stored before income entries, and old cached data). */
  direction?: Direction | undefined;
}

/**
 * Today's net spending in kuruş: expenses minus refunds, on spending-kind types only.
 * Investment and income-kind types are not spending and are left out. A type the catalog does not know
 * (e.g. archived) counts as spending. Sources, by expense id:
 * - server expenses of today + unsent creates of today;
 * - a create already visible in the server list is not counted again;
 * - an expense with a queued DELETE is excluded wherever it comes from;
 * - failed (rejected) creates are not saved, so they do not count.
 * The result is negative when refunds exceed spending.
 */
export function computeTodayTotal(
  serverToday: readonly TodayEntry[],
  outbox: readonly OutboxItem[],
  today: string,
  timeZone: string,
  kindOf: (typeId: string) => CategoryKind | undefined = () => "spending",
): number {
  const deleted = new Set(outbox.filter((i) => i.kind === "delete").map((i) => i.expenseId));
  const seen = new Set<string>();
  let total = 0;
  const add = (e: TodayEntry) => {
    if ((kindOf(e.typeId) ?? "spending") !== "spending") return;
    total += e.direction === "income" ? -e.amountMinor : e.amountMinor;
  };
  for (const e of serverToday) {
    seen.add(e.id);
    if (!deleted.has(e.id)) add(e);
  }
  for (const i of outbox) {
    if (i.kind !== "create" || i.state !== "pending" || !i.payload) continue;
    if (seen.has(i.expenseId) || deleted.has(i.expenseId)) continue;
    if (localDateForInstant(i.payload.occurredAt, timeZone) !== today) continue;
    add({ id: i.expenseId, typeId: i.payload.typeId, amountMinor: i.payload.amountMinor, direction: i.payload.direction });
  }
  return total;
}
