import {
  CategoryListResponseSchema,
  CategorySchema,
  DeleteTypeResponseSchema,
  ExpenseTypeSchema,
  TypeListResponseSchema,
  type Category,
  type CategoryKind,
  type ExpenseType,
} from "@nomi/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { saveCatalog, type Catalog } from "./catalogCache";
import { queryClient, keys } from "./queryClient";

/** Everything the settings screen edits: all types (archived included) and all categories. */
export interface FullCatalog {
  types: ExpenseType[];
  categories: Category[];
}

const byOrder = <T extends { sortOrder: number }>(a: T, b: T) => a.sortOrder - b.sortOrder;

export function activeCatalogOf(full: FullCatalog): Catalog {
  return { types: full.types.filter((t) => t.archivedAt === null).sort(byOrder), categories: [...full.categories].sort(byOrder) };
}

export async function fetchFullCatalog(): Promise<FullCatalog> {
  const [t, c] = await Promise.all([
    api.get("/api/types?includeArchived=true", { schema: TypeListResponseSchema }),
    api.get("/api/categories", { schema: CategoryListResponseSchema }),
  ]);
  return { types: [...t.types].sort(byOrder), categories: [...c.categories].sort(byOrder) };
}

/**
 * Re-reads the catalogue from the server and publishes it to every consumer at once:
 * the settings view, the entry screen's live query and the IndexedDB copy used offline.
 */
export async function refreshCatalog(userId: string): Promise<FullCatalog> {
  const full = await fetchFullCatalog();
  const active = activeCatalogOf(full);
  queryClient.setQueryData(keys.fullCatalog(userId), full);
  queryClient.setQueryData(keys.catalog(userId), active);
  // Names, colours, kinds and the type-to-category mapping all feed the statistics screens.
  void queryClient.invalidateQueries({ queryKey: keys.catalogFull(userId) });
  void queryClient.invalidateQueries({ queryKey: keys.stats(userId) });
  void queryClient.invalidateQueries({ queryKey: keys.expenses(userId) });
  await saveCatalog(userId, active);
  return full;
}

export function useFullCatalog(userId: string) {
  return useQuery({ queryKey: keys.fullCatalog(userId), queryFn: fetchFullCatalog, staleTime: 0 });
}

/**
 * Runs a write, then publishes the new catalogue (also after a failed write, since the failure may mean
 * the screen was stale). A failed refresh only invalidates.
 */
async function mutate<T>(userId: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } finally {
    try {
      await refreshCatalog(userId);
    } catch {
      void queryClient.invalidateQueries({ queryKey: keys.fullCatalog(userId) });
      void queryClient.invalidateQueries({ queryKey: keys.catalog(userId) });
    }
  }
}

export interface TypeFields {
  name: string;
  icon: string;
  categoryId: string;
}
export interface CategoryFields {
  name: string;
  color: string;
  kind: CategoryKind;
}

export const catalogApi = {
  createType: (userId: string, f: TypeFields) =>
    mutate(userId, () => api.post("/api/types", f, { schema: ExpenseTypeSchema })),
  updateType: (userId: string, id: string, patch: Partial<TypeFields> & { sortOrder?: number; archived?: boolean }) =>
    mutate(userId, () => api.patch(`/api/types/${id}`, patch, { schema: ExpenseTypeSchema })),
  deleteType: (userId: string, id: string) =>
    mutate(userId, async () => (await api.delete(`/api/types/${id}`, { schema: DeleteTypeResponseSchema })).result),
  createCategory: (userId: string, f: CategoryFields) =>
    mutate(userId, () => api.post("/api/categories", f, { schema: CategorySchema })),
  updateCategory: (userId: string, id: string, patch: Partial<CategoryFields> & { sortOrder?: number }) =>
    mutate(userId, () => api.patch(`/api/categories/${id}`, patch, { schema: CategorySchema })),
  deleteCategory: (userId: string, id: string) => mutate(userId, () => api.delete(`/api/categories/${id}`)),
  /** Renumbers `orderedIds` as 0..n-1 and only sends the rows whose position changed. */
  async reorder(
    userId: string,
    kind: "types" | "categories",
    rows: { id: string; sortOrder: number }[],
    orderedIds: string[],
  ) {
    const current = new Map(rows.map((r) => [r.id, r.sortOrder]));
    const changes = orderedIds.map((id, i) => ({ id, sortOrder: i })).filter((r) => current.get(r.id) !== r.sortOrder);
    await mutate(userId, () =>
      Promise.all(changes.map((r) => api.patch(`/api/${kind}/${r.id}`, { sortOrder: r.sortOrder }))),
    );
  },
};
