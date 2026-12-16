import type { Category, CreateCategoryRequest, CreateTypeRequest, ExpenseType, UpdateCategoryRequest, UpdateTypeRequest } from "@nomi/shared";
import { and, asc, count, eq, isNull, max, sql } from "drizzle-orm";
import type { Clock } from "../clock.js";
import type { Db } from "../db/connection.js";
import { categories, expenses, expenseTypes } from "../db/schema.js";
import { AppError } from "../errors.js";
import { isUniqueViolation } from "./sql-errors.js";

type CategoryRow = typeof categories.$inferSelect;
type TypeRow = typeof expenseTypes.$inferSelect;

const toCategory = (r: CategoryRow): Category => ({ id: r.id, name: r.name, color: r.color, sortOrder: r.sortOrder, kind: r.kind });
const toType = (r: TypeRow): ExpenseType => ({
  id: r.id,
  categoryId: r.categoryId,
  name: r.name,
  icon: r.icon,
  sortOrder: r.sortOrder,
  archivedAt: r.archivedAt,
});

/** Categories and expense types. Every method takes `userId` first and never touches other users' rows. */
export function createCatalogRepository(db: Db, clock: Clock, newId: () => string = () => crypto.randomUUID()) {
  const categoryRow = (userId: string, id: string) =>
    db.select().from(categories).where(and(eq(categories.userId, userId), eq(categories.id, id))).get();
  const typeRow = (userId: string, id: string) =>
    db.select().from(expenseTypes).where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.id, id))).get();

  function guardUnique<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError("CONFLICT", { cause: err });
      throw err;
    }
  }

  return {
    listCategories(userId: string): Category[] {
      return db
        .select()
        .from(categories)
        .where(eq(categories.userId, userId))
        .orderBy(asc(categories.sortOrder), asc(categories.name))
        .all()
        .map(toCategory);
    },

    getCategory(userId: string, id: string): Category | undefined {
      const r = categoryRow(userId, id);
      return r && toCategory(r);
    },

    createCategory(userId: string, input: CreateCategoryRequest): Category {
      return guardUnique(() =>
        db.transaction((tx) => {
          const sortOrder =
            input.sortOrder ??
            (tx.select({ m: max(categories.sortOrder) }).from(categories).where(eq(categories.userId, userId)).get()?.m ?? -1) + 1;
          const row = { userId, id: newId(), name: input.name, color: input.color, kind: input.kind, sortOrder };
          tx.insert(categories).values(row).run();
          return toCategory(row);
        }),
      );
    },

    updateCategory(userId: string, id: string, patch: UpdateCategoryRequest): Category {
      return guardUnique(() =>
        db.transaction((tx) => {
          const existing = tx.select().from(categories).where(and(eq(categories.userId, userId), eq(categories.id, id))).get();
          if (!existing) throw new AppError("NOT_FOUND");
          const next = { ...existing, ...patch };
          tx.update(categories)
            .set({ name: next.name, color: next.color, kind: next.kind, sortOrder: next.sortOrder })
            .where(and(eq(categories.userId, userId), eq(categories.id, id)))
            .run();
          return toCategory(next);
        }),
      );
    },

    /** 404 if unknown, 409 CATEGORY_NOT_EMPTY if any type (archived included) belongs to it. */
    deleteCategory(userId: string, id: string): void {
      db.transaction((tx) => {
        if (!tx.select().from(categories).where(and(eq(categories.userId, userId), eq(categories.id, id))).get()) {
          throw new AppError("NOT_FOUND");
        }
        const n = tx
          .select({ n: count() })
          .from(expenseTypes)
          .where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.categoryId, id)))
          .get()?.n;
        if (n) throw new AppError("CATEGORY_NOT_EMPTY");
        tx.delete(categories).where(and(eq(categories.userId, userId), eq(categories.id, id))).run();
      });
    },

    listTypes(userId: string, includeArchived: boolean): ExpenseType[] {
      return db
        .select()
        .from(expenseTypes)
        .where(includeArchived ? eq(expenseTypes.userId, userId) : and(eq(expenseTypes.userId, userId), isNull(expenseTypes.archivedAt)))
        .orderBy(asc(expenseTypes.sortOrder), asc(expenseTypes.name))
        .all()
        .map(toType);
    },

    getType(userId: string, id: string): ExpenseType | undefined {
      const r = typeRow(userId, id);
      return r && toType(r);
    },

    createType(userId: string, input: CreateTypeRequest): ExpenseType {
      return guardUnique(() =>
        db.transaction((tx) => {
          if (!tx.select().from(categories).where(and(eq(categories.userId, userId), eq(categories.id, input.categoryId))).get()) {
            throw new AppError("NOT_FOUND");
          }
          const sortOrder =
            input.sortOrder ??
            (tx.select({ m: max(expenseTypes.sortOrder) }).from(expenseTypes).where(eq(expenseTypes.userId, userId)).get()?.m ?? -1) + 1;
          const row = { userId, id: newId(), categoryId: input.categoryId, name: input.name, icon: input.icon, sortOrder, archivedAt: null };
          tx.insert(expenseTypes).values(row).run();
          return toType(row);
        }),
      );
    },

    updateType(userId: string, id: string, patch: UpdateTypeRequest): ExpenseType {
      return guardUnique(() =>
        db.transaction((tx) => {
          const existing = tx.select().from(expenseTypes).where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.id, id))).get();
          if (!existing) throw new AppError("NOT_FOUND");
          if (
            patch.categoryId !== undefined &&
            !tx.select().from(categories).where(and(eq(categories.userId, userId), eq(categories.id, patch.categoryId))).get()
          ) {
            throw new AppError("NOT_FOUND");
          }
          let archivedAt = existing.archivedAt;
          if (patch.archived === true && archivedAt === null) archivedAt = clock.now();
          if (patch.archived === false) archivedAt = null;
          const next = {
            ...existing,
            categoryId: patch.categoryId ?? existing.categoryId,
            name: patch.name ?? existing.name,
            icon: patch.icon ?? existing.icon,
            sortOrder: patch.sortOrder ?? existing.sortOrder,
            archivedAt,
          };
          tx.update(expenseTypes)
            .set({ categoryId: next.categoryId, name: next.name, icon: next.icon, sortOrder: next.sortOrder, archivedAt: next.archivedAt })
            .where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.id, id)))
            .run();
          return toType(next);
        }),
      );
    },

    /** Hard-deletes an unused type, archives a referenced one; atomic. 404 if unknown. */
    deleteType(userId: string, id: string): "deleted" | "archived" {
      return db.transaction(
        (tx) => {
          const existing = tx.select().from(expenseTypes).where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.id, id))).get();
          if (!existing) throw new AppError("NOT_FOUND");
          const used = tx
            .select({ n: count() })
            .from(expenses)
            .where(and(eq(expenses.userId, userId), eq(expenses.typeId, id)))
            .get()?.n;
          if (used) {
            tx.update(expenseTypes)
              .set({ archivedAt: sql`coalesce(${expenseTypes.archivedAt}, ${clock.now()})` })
              .where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.id, id)))
              .run();
            return "archived" as const;
          }
          tx.delete(expenseTypes).where(and(eq(expenseTypes.userId, userId), eq(expenseTypes.id, id))).run();
          return "deleted" as const;
        },
        { behavior: "immediate" },
      );
    },
  };
}
export type CatalogRepository = ReturnType<typeof createCatalogRepository>;
