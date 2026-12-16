import { CategorySchema, ExpenseTypeSchema, type Category, type ExpenseType } from "@nomi/shared";
import { z } from "zod";
import { inTx, req, STORE_CATALOG } from "./db";

/** Types and categories last seen from the server, stored per user so entry works offline. */
export interface Catalog {
  types: ExpenseType[];
  categories: Category[];
}

interface CatalogRecord extends Catalog {
  userId: string;
  savedAt: number;
}

const CatalogShape = z.object({ types: z.array(ExpenseTypeSchema), categories: z.array(CategorySchema) });

/**
 * Whatever an older release stored: a record that no longer fits the current shape (e.g. a category with an
 * unknown or missing kind) is dropped instead of breaking the screen. The server copy then replaces it.
 */
export function sanitizeCatalog(value: unknown): Catalog | null {
  const r = CatalogShape.safeParse(value);
  return r.success ? r.data : null;
}

export async function loadCatalog(userId: string): Promise<Catalog | null> {
  try {
    const rec = await inTx([STORE_CATALOG], "readonly", (tx) =>
      req(tx.objectStore(STORE_CATALOG).get(userId) as IDBRequest<CatalogRecord | undefined>),
    );
    // Defensive: a record must belong to the requested user.
    return rec && rec.userId === userId ? sanitizeCatalog({ types: rec.types, categories: rec.categories }) : null;
  } catch {
    return null;
  }
}

export async function saveCatalog(userId: string, catalog: Catalog): Promise<void> {
  try {
    await inTx([STORE_CATALOG], "readwrite", (tx) =>
      req(tx.objectStore(STORE_CATALOG).put({ userId, savedAt: Date.now(), ...catalog })),
    );
  } catch {
    /* cache is best effort */
  }
}
