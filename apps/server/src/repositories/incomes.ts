import type { MonthlyIncome } from "@nomi/shared";
import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/connection.js";
import { monthlyIncomes } from "../db/schema.js";

export function createIncomeRepository(db: Db) {
  return {
    /** Explicitly set months only, ascending. */
    listIncomes(userId: string): MonthlyIncome[] {
      return db
        .select({ month: monthlyIncomes.month, amountMinor: monthlyIncomes.amountMinor })
        .from(monthlyIncomes)
        .where(eq(monthlyIncomes.userId, userId))
        .orderBy(asc(monthlyIncomes.month))
        .all();
    },

    upsertIncome(userId: string, month: string, amountMinor: number): MonthlyIncome {
      db.insert(monthlyIncomes)
        .values({ userId, month, amountMinor })
        .onConflictDoUpdate({ target: [monthlyIncomes.userId, monthlyIncomes.month], set: { amountMinor: sql`excluded.amount_minor` } })
        .run();
      return { month, amountMinor };
    },
  };
}
export type IncomeRepository = ReturnType<typeof createIncomeRepository>;
