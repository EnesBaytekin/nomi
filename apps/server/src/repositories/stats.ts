import type { Bucket, CategoryKind } from "@nomi/shared";
import type { Db } from "../db/connection.js";

/** Aggregation queries over `expenses.local_date`. All SQL for statistics lives here; `userId` is always first. */

export type StatsScope = "spending" | "investment" | "income" | "all";
export type StatsGroupBy = "none" | "type" | "category";
export type ItemKind = "type" | "category";

export interface ItemInfo {
  id: string;
  name: string;
  color: string;
  kind: CategoryKind;
}

export interface BucketAmountRow {
  bucket: string;
  id: string | null;
  name: string | null;
  color: string | null;
  amount: number;
}

const DEFAULT_TIMEZONE = "Europe/Istanbul";

const SCOPE_SQL: Record<StatsScope, string> = {
  spending: "AND c.kind = 'spending'",
  investment: "AND c.kind = 'investment'",
  income: "AND c.kind = 'income'",
  all: "AND c.kind IN ('spending','investment')",
};

/**
 * Natural sign of the inner net (expenses minus income entries): spending/investment keep it, income categories
 * flip it so that income entries count positively there. Results can be negative.
 */
const NATURAL = "CASE WHEN c.kind = 'income' THEN -x.amount ELSE x.amount END";

/** SQL expression (over e.local_date) giving the bucket start date. Weeks start Monday. */
const BUCKET_SQL: Record<Bucket, string> = {
  day: "e.local_date",
  week: "date(e.local_date, 'weekday 0', '-6 days')",
  month: "substr(e.local_date, 1, 7) || '-01'",
};

const placeholders = (n: number) => Array.from({ length: n }, () => "?").join(",");

/**
 * Aggregation is two-step: first per (bucket, type_id) straight off the expenses index, then the small result is
 * joined to types/categories. Joining per expense row instead is about 2x slower at 100k rows.
 */
const innerAgg = (bucketExpr: string, withBucket: boolean, typeFilter = "") => `(
    SELECT ${withBucket ? `${bucketExpr} AS bucket,` : ""} e.type_id AS type_id,
           SUM(CASE WHEN e.direction = 'income' THEN -e.amount_minor ELSE e.amount_minor END) AS amount
    FROM expenses e
    WHERE e.user_id = ? AND e.local_date >= ? AND e.local_date <= ? ${typeFilter}
    GROUP BY ${withBucket ? "bucket," : ""} e.type_id
  ) x
  JOIN expense_types t ON t.user_id = ? AND t.id = x.type_id
  JOIN categories c ON c.user_id = t.user_id AND c.id = t.category_id`;

export function getUserTimezone(db: Db, userId: string): string {
  const row = db.$client.prepare("SELECT timezone FROM users WHERE id = ?").get(userId) as
    | { timezone: string }
    | undefined;
  return row?.timezone ?? DEFAULT_TIMEZONE;
}

/** Looks up the user's own types or categories by id. Foreign/unknown ids are simply absent from the result. */
export function findItems(db: Db, userId: string, kind: ItemKind, ids: string[]): ItemInfo[] {
  if (ids.length === 0) return [];
  const sql =
    kind === "type"
      ? `SELECT t.id AS id, t.name AS name, c.color AS color, c.kind AS kind
         FROM expense_types t JOIN categories c ON c.user_id = t.user_id AND c.id = t.category_id
         WHERE t.user_id = ? AND t.id IN (${placeholders(ids.length)})`
      : `SELECT c.id AS id, c.name AS name, c.color AS color, c.kind AS kind
         FROM categories c WHERE c.user_id = ? AND c.id IN (${placeholders(ids.length)})`;
  return db.$client.prepare(sql).all(userId, ...ids) as ItemInfo[];
}

function itemColumns(groupBy: StatsGroupBy): { id: string; name: string; color: string } {
  if (groupBy === "type") return { id: "t.id", name: "t.name", color: "c.color" };
  if (groupBy === "category") return { id: "c.id", name: "c.name", color: "c.color" };
  return { id: "NULL", name: "NULL", color: "NULL" };
}

/**
 * Sum of amount per (bucket, item) for local dates in [from, to]. Without `ids` the scope filter applies;
 * with `ids` (type ids for groupBy=type, category ids for groupBy=category) the scope is ignored.
 */
export function seriesRows(
  db: Db,
  userId: string,
  q: { from: string; to: string; bucket: Bucket; groupBy: StatsGroupBy; scope: StatsScope; ids?: string[] },
): BucketAmountRow[] {
  const cols = itemColumns(q.groupBy);
  const useIds = q.groupBy !== "none" && q.ids !== undefined && q.ids.length > 0;
  const ids = useIds ? q.ids! : [];
  const typeFilter = useIds && q.groupBy === "type" ? `AND e.type_id IN (${placeholders(ids.length)})` : "";
  const catFilter = useIds && q.groupBy === "category" ? `AND c.id IN (${placeholders(ids.length)})` : "";
  const scopeFilter = useIds ? "" : SCOPE_SQL[q.scope];
  const groupKey = q.groupBy === "none" ? "" : `, ${cols.id}`;
  const sql = `SELECT x.bucket AS bucket, ${cols.id} AS id, ${cols.name} AS name, ${cols.color} AS color,
      SUM(${NATURAL}) AS amount
    FROM ${innerAgg(BUCKET_SQL[q.bucket], true, typeFilter)}
    WHERE 1 = 1 ${scopeFilter} ${catFilter}
    GROUP BY x.bucket${groupKey}`;
  const params = [userId, q.from, q.to, ...(typeFilter ? ids : []), userId, ...(catFilter ? ids : [])];
  return db.$client.prepare(sql).all(...params) as BucketAmountRow[];
}

export interface ItemAmountRow {
  id: string;
  name: string;
  color: string;
  kind: CategoryKind;
  amount: number;
}

/** Natural-sign net per type/category for local dates in [from, to], all kinds (callers filter). */
export function itemTotals(db: Db, userId: string, kind: ItemKind, from: string, to: string): ItemAmountRow[] {
  const cols = itemColumns(kind);
  const sql = `SELECT ${cols.id} AS id, ${cols.name} AS name, ${cols.color} AS color, c.kind AS kind,
      SUM(${NATURAL}) AS amount
    FROM ${innerAgg("", false)}
    GROUP BY ${cols.id}`;
  return db.$client.prepare(sql).all(userId, from, to, userId) as ItemAmountRow[];
}

/** Net spending (kind 'spending': expenses minus income entries) for local dates in [from, to]; can be negative. */
export function spendingTotal(db: Db, userId: string, from: string, to: string): number {
  const row = db.$client
    .prepare(
      `SELECT COALESCE(SUM(x.amount), 0) AS amount FROM ${innerAgg("", false)} WHERE c.kind = 'spending'`,
    )
    .get(userId, from, to, userId) as { amount: number };
  return row.amount;
}

/** Latest income row with month <= `month` (carried forward). */
export function effectiveIncome(
  db: Db,
  userId: string,
  month: string,
): { month: string; amountMinor: number } | null {
  const row = db.$client
    .prepare(
      `SELECT month, amount_minor AS amountMinor FROM monthly_incomes
       WHERE user_id = ? AND month <= ? ORDER BY month DESC LIMIT 1`,
    )
    .get(userId, month) as { month: string; amountMinor: number } | undefined;
  return row ?? null;
}

/** Local date of the user's first expense entry (direction 'expense'), or null. Anchors the compare averages. */
export function firstExpenseDate(db: Db, userId: string): string | null {
  const row = db.$client
    .prepare("SELECT MIN(local_date) AS d FROM expenses WHERE user_id = ? AND direction = 'expense'")
    .get(userId) as { d: string | null };
  return row.d;
}

/** Local date of the user's first entry of any direction (uses expenses_user_local_date_idx), or null. */
export function firstEntryDate(db: Db, userId: string): string | null {
  const row = db.$client.prepare("SELECT MIN(local_date) AS d FROM expenses WHERE user_id = ?").get(userId) as {
    d: string | null;
  };
  return row.d;
}
