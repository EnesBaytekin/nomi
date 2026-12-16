import { localDateForInstant } from "@nomi/shared";
import type { CreateExpenseRequest, Expense, ListExpensesQuery, UpdateExpenseRequest } from "@nomi/shared";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Clock } from "../clock.js";
import type { Db } from "../db/connection.js";
import { expenses, expenseTypes, users } from "../db/schema.js";
import { AppError } from "../errors.js";
import { isUniqueViolation } from "./sql-errors.js";

type ExpenseRow = typeof expenses.$inferSelect;

const DEFAULT_TIMEZONE = "Europe/Istanbul";

const toExpense = (r: ExpenseRow): Expense => ({
  id: r.id,
  typeId: r.typeId,
  amountMinor: r.amountMinor,
  direction: r.direction,
  occurredAt: r.occurredAt,
  localDate: r.localDate,
  note: r.note,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

/** Empty/blank and missing notes are the same thing: null. */
const normalizeNote = (n: string | null | undefined): string | null => (n === null || n === undefined || n === "" ? null : n);

export function encodeCursor(occurredAt: number, id: string): string {
  return Buffer.from(`${occurredAt}|${id}`, "utf8").toString("base64url");
}

/** Returns null for anything that is not a cursor produced by `encodeCursor`. */
export function decodeCursor(cursor: string): { occurredAt: number; id: string } | null {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null;
  const m = /^(\d{1,16})\|([0-9a-fA-F-]{36})$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  if (!m) return null;
  const occurredAt = Number(m[1]);
  if (!Number.isSafeInteger(occurredAt)) return null;
  return { occurredAt, id: m[2]! };
}

export function createExpenseRepository(db: Db, clock: Clock) {
  function timezoneOf(q: Pick<Db, "select">, userId: string): string {
    return q.select({ tz: users.timezone }).from(users).where(eq(users.id, userId)).get()?.tz ?? DEFAULT_TIMEZONE;
  }

  function samePayload(row: ExpenseRow, input: CreateExpenseRequest): boolean {
    return (
      row.typeId === input.typeId &&
      row.amountMinor === input.amountMinor &&
      row.direction === input.direction &&
      row.occurredAt === input.occurredAt &&
      row.note === normalizeNote(input.note)
    );
  }

  const findOwn = (q: Pick<Db, "select">, userId: string, id: string) =>
    q.select().from(expenses).where(and(eq(expenses.userId, userId), eq(expenses.id, id))).get();

  return {
    getExpense(userId: string, id: string): Expense | undefined {
      const r = findOwn(db, userId, id);
      return r && toExpense(r);
    },

    /**
     * Idempotent create. The id lookup happens BEFORE the archived-type check, so replaying a create whose type
     * was archived in the meantime still returns the existing row (`created: false`).
     */
    createExpense(userId: string, input: CreateExpenseRequest): { expense: Expense; created: boolean } {
      const replay = (row: ExpenseRow) => {
        if (!samePayload(row, input)) throw new AppError("IDEMPOTENCY_CONFLICT");
        return { expense: toExpense(row), created: false };
      };
      try {
        return db.transaction(
          (tx) => {
            const existing = findOwn(tx, userId, input.id);
            if (existing) return replay(existing);
            const type = tx
              .select({ archivedAt: expenseTypes.archivedAt })
              .from(expenseTypes)
              .where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.id, input.typeId)))
              .get();
            if (!type) throw new AppError("NOT_FOUND");
            if (type.archivedAt !== null) throw new AppError("TYPE_ARCHIVED");
            const now = clock.now();
            const row: ExpenseRow = {
              userId,
              id: input.id,
              typeId: input.typeId,
              amountMinor: input.amountMinor,
              direction: input.direction,
              occurredAt: input.occurredAt,
              localDate: localDateForInstant(input.occurredAt, timezoneOf(tx, userId)),
              note: normalizeNote(input.note),
              createdAt: now,
              updatedAt: now,
            };
            tx.insert(expenses).values(row).run();
            return { expense: toExpense(row), created: true };
          },
          { behavior: "immediate" },
        );
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // Lost a concurrent insert race (e.g. another process): the winner's row is now visible.
        const row = findOwn(db, userId, input.id);
        if (!row) throw err;
        return replay(row);
      }
    },

    /** Moving to a different archived type is 409; keeping the current (even archived) type is fine. */
    updateExpense(userId: string, id: string, patch: UpdateExpenseRequest): Expense {
      return db.transaction(
        (tx) => {
          const existing = findOwn(tx, userId, id);
          if (!existing) throw new AppError("NOT_FOUND");
          if (patch.typeId !== undefined && patch.typeId !== existing.typeId) {
            const type = tx
              .select({ archivedAt: expenseTypes.archivedAt })
              .from(expenseTypes)
              .where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.id, patch.typeId)))
              .get();
            if (!type) throw new AppError("NOT_FOUND");
            if (type.archivedAt !== null) throw new AppError("TYPE_ARCHIVED");
          }
          const occurredAt = patch.occurredAt ?? existing.occurredAt;
          const next: ExpenseRow = {
            ...existing,
            typeId: patch.typeId ?? existing.typeId,
            amountMinor: patch.amountMinor ?? existing.amountMinor,
            direction: patch.direction ?? existing.direction,
            occurredAt,
            localDate:
              patch.occurredAt !== undefined ? localDateForInstant(occurredAt, timezoneOf(tx, userId)) : existing.localDate,
            note: patch.note === undefined ? existing.note : normalizeNote(patch.note),
            updatedAt: clock.now(),
          };
          tx.update(expenses)
            .set({
              typeId: next.typeId,
              amountMinor: next.amountMinor,
              direction: next.direction,
              occurredAt: next.occurredAt,
              localDate: next.localDate,
              note: next.note,
              updatedAt: next.updatedAt,
            })
            .where(and(eq(expenses.userId, userId), eq(expenses.id, id)))
            .run();
          return toExpense(next);
        },
        { behavior: "immediate" },
      );
    },

    /** 404 if unknown. */
    deleteExpense(userId: string, id: string): void {
      const r = db.delete(expenses).where(and(eq(expenses.userId, userId), eq(expenses.id, id))).run();
      if (r.changes === 0) throw new AppError("NOT_FOUND");
    },

    /** Sorted occurredAt DESC, id DESC; keyset pagination, stable over ties. Malformed cursor -> 400. */
    listExpenses(
      userId: string,
      q: Pick<ListExpensesQuery, "from" | "to" | "direction" | "typeIds" | "categoryIds" | "cursor" | "limit">,
    ): { expenses: Expense[]; nextCursor: string | null } {
      const conds: (SQL | undefined)[] = [eq(expenses.userId, userId)];
      if (q.from) conds.push(sql`${expenses.localDate} >= ${q.from}`);
      if (q.to) conds.push(sql`${expenses.localDate} <= ${q.to}`);
      if (q.direction) conds.push(eq(expenses.direction, q.direction));

      const byType = q.typeIds?.length ? inArray(expenses.typeId, q.typeIds) : undefined;
      const byCategory = q.categoryIds?.length
        ? inArray(
            expenses.typeId,
            db
              .select({ id: expenseTypes.id })
              .from(expenseTypes)
              .where(and(eq(expenseTypes.userId, userId), inArray(expenseTypes.categoryId, q.categoryIds))),
          )
        : undefined;
      if (byType && byCategory) conds.push(or(byType, byCategory));
      else if (byType ?? byCategory) conds.push(byType ?? byCategory);

      if (q.cursor !== undefined) {
        const c = decodeCursor(q.cursor);
        if (!c) throw new AppError("VALIDATION_ERROR", { details: [{ path: "cursor", message: "Geçersiz imleç." }] });
        conds.push(or(lt(expenses.occurredAt, c.occurredAt), and(eq(expenses.occurredAt, c.occurredAt), lt(expenses.id, c.id))));
      }

      const rows = db
        .select()
        .from(expenses)
        .where(and(...conds))
        .orderBy(desc(expenses.occurredAt), desc(expenses.id))
        .limit(q.limit + 1)
        .all();
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return {
        expenses: page.map(toExpense),
        nextCursor: rows.length > q.limit && last ? encodeCursor(last.occurredAt, last.id) : null,
      };
    },
  };
}
export type ExpenseRepository = ReturnType<typeof createExpenseRepository>;
