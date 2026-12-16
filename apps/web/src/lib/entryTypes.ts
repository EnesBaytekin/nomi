import type { Category, CategoryKind, Direction, ExpenseType } from "@nomi/shared";

export interface TypeEntry {
  type: ExpenseType;
  category: Category | undefined;
}

export interface TypeSections {
  /** Gider: all spending and investment types. Gelir: income-kind types. */
  primary: TypeEntry[];
  /** Gelir only: the other types ("İade"), for refunds. */
  refund: TypeEntry[];
}

/** An unknown category counts as spending, so a type is never hidden by a missing catalog row. */
export function kindOfType(
  typeId: string,
  types: readonly ExpenseType[],
  categories: readonly Category[],
): CategoryKind | undefined {
  const t = types.find((x) => x.id === typeId);
  if (!t) return undefined;
  return categories.find((c) => c.id === t.categoryId)?.kind ?? "spending";
}

/** An expense never goes on an income-kind type; an income may go on any type (on a spending type it is a refund). */
export function isTypeAllowed(direction: Direction, kind: CategoryKind | undefined): boolean {
  return direction === "income" || kind !== "income";
}

export function typesForDirection(
  types: readonly ExpenseType[],
  categories: readonly Category[],
  direction: Direction,
): TypeSections {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const entries = [...types]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((type): TypeEntry => ({ type, category: byId.get(type.categoryId) }));
  const isIncome = (e: TypeEntry) => e.category?.kind === "income";
  if (direction === "expense") return { primary: entries.filter((e) => !isIncome(e)), refund: [] };
  return { primary: entries.filter(isIncome), refund: entries.filter((e) => !isIncome(e)) };
}

export function visibleTypeIds(sections: TypeSections): Set<string> {
  return new Set([...sections.primary, ...sections.refund].map((e) => e.type.id));
}
