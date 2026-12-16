import type { DbHandle } from "../src/db/connection.js";
import { insertUser } from "./helpers.js";

/** Deterministic UUID for readable fixtures: uuid(7) -> 00000000-0000-4000-8000-000000000007. */
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export type World = ReturnType<typeof world>;

/** Raw-SQL fixture writer; test data only. */
export function world(handle: DbHandle) {
  const s = handle.sqlite;
  let seq = 100_000;
  return {
    user(id: string, timezone?: string) {
      insertUser(handle, id);
      if (timezone) s.prepare("UPDATE users SET timezone = ? WHERE id = ?").run(timezone, id);
    },
    category(userId: string, id: string, name: string, kind: "spending" | "investment" | "income" = "spending", color = "#112233") {
      s.prepare("INSERT INTO categories (user_id,id,name,color,sort_order,kind) VALUES (?,?,?,?,0,?)").run(userId, id, name, color, kind);
    },
    type(userId: string, id: string, categoryId: string, name: string, archived = false) {
      s.prepare("INSERT INTO expense_types (user_id,id,category_id,name,icon,sort_order,archived_at) VALUES (?,?,?,?,'x',0,?)").run(
        userId, id, categoryId, name, archived ? 1 : null,
      );
    },
    moveType(userId: string, typeId: string, categoryId: string) {
      s.prepare("UPDATE expense_types SET category_id = ? WHERE user_id = ? AND id = ?").run(categoryId, userId, typeId);
    },
    archive(userId: string, typeId: string) {
      s.prepare("UPDATE expense_types SET archived_at = 1 WHERE user_id = ? AND id = ?").run(userId, typeId);
    },
    expense(userId: string, typeId: string, localDate: string, amountMinor: number, direction: "expense" | "income" = "expense") {
      seq += 1;
      s.prepare(
        "INSERT INTO expenses (user_id,id,type_id,amount_minor,direction,occurred_at,local_date,note,created_at,updated_at) VALUES (?,?,?,?,?,0,?,NULL,0,0)",
      ).run(userId, uuid(seq), typeId, amountMinor, direction, localDate);
    },
    /** An income entry (direction 'income'). */
    entryIncome(userId: string, typeId: string, localDate: string, amountMinor: number) {
      this.expense(userId, typeId, localDate, amountMinor, "income");
    },
    income(userId: string, month: string, amountMinor: number) {
      s.prepare("INSERT INTO monthly_incomes (user_id,month,amount_minor) VALUES (?,?,?)").run(userId, month, amountMinor);
    },
  };
}
