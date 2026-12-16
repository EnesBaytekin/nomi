import type { Category, ExpenseType } from "@nomi/shared";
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

export async function loadCatalog(userId: string): Promise<Catalog | null> {
  try {
    const rec = await inTx([STORE_CATALOG], "readonly", (tx) =>
      req(tx.objectStore(STORE_CATALOG).get(userId) as IDBRequest<CatalogRecord | undefined>),
    );
    // Defensive: a record must belong to the requested user.
    return rec && rec.userId === userId ? { types: rec.types, categories: rec.categories } : null;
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
