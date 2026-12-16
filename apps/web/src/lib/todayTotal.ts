import { localDateForInstant, type Expense } from "@nomi/shared";
import type { OutboxItem } from "./outbox";

/**
 * Today's total in kuruş = server expenses of today + unsent creates of today, by expense id:
 * - a create already visible in the server list is not counted again;
 * - an expense with a queued DELETE is excluded wherever it comes from;
 * - failed (rejected) creates are not saved, so they do not count.
 */
export function computeTodayTotal(
  serverToday: readonly Pick<Expense, "id" | "amountMinor">[],
  outbox: readonly OutboxItem[],
  today: string,
  timeZone: string,
): number {
  const deleted = new Set(outbox.filter((i) => i.kind === "delete").map((i) => i.expenseId));
  const seen = new Set<string>();
  let total = 0;
  for (const e of serverToday) {
    seen.add(e.id);
    if (!deleted.has(e.id)) total += e.amountMinor;
  }
  for (const i of outbox) {
    if (i.kind !== "create" || i.state !== "pending" || !i.payload) continue;
    if (seen.has(i.expenseId) || deleted.has(i.expenseId)) continue;
    if (localDateForInstant(i.payload.occurredAt, timeZone) !== today) continue;
    total += i.payload.amountMinor;
  }
  return total;
}
