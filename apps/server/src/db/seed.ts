import { randomUUID } from "node:crypto";
import type { CategoryKind } from "@nomi/shared";
import type { Db } from "./connection.js";
import { categories, expenseTypes } from "./schema.js";

interface SeedCategory {
  name: string;
  color: string;
  kind: CategoryKind;
  types: { name: string; icon: string }[];
}

/** Per-user starter catalog (docs/architecture.md, "Seed per user"). Order = sort_order. */
export const SEED_CATALOG: readonly SeedCategory[] = [
  {
    name: "Yeme İçme",
    color: "#f97316",
    kind: "spending",
    types: [
      { name: "Yemek", icon: "🍽️" },
      { name: "Abur cubur", icon: "🍫" },
    ],
  },
  {
    name: "Ulaşım ve Seyahat",
    color: "#0ea5e9",
    kind: "spending",
    types: [
      { name: "Ulaşım", icon: "🚌" },
      { name: "Konaklama", icon: "🏨" },
    ],
  },
  {
    name: "Dijital",
    color: "#8b5cf6",
    kind: "spending",
    types: [
      { name: "Yapay zeka", icon: "🤖" },
      { name: "Sunucu", icon: "🖥️" },
      { name: "Telefon", icon: "📱" },
    ],
  },
  {
    name: "Kişisel ve Sosyal",
    color: "#ec4899",
    kind: "spending",
    types: [
      { name: "Kişisel", icon: "🧴" },
      { name: "Eğlence", icon: "🎬" },
      { name: "Hediye", icon: "🎁" },
    ],
  },
  {
    name: "Yatırım",
    color: "#10b981",
    kind: "investment",
    types: [
      { name: "Altın", icon: "🪙" },
      { name: "Borsa", icon: "📈" },
    ],
  },
  {
    name: "Gelir",
    color: "#22c55e",
    kind: "income",
    types: [{ name: "Ek gelir", icon: "💵" }],
  },
];

/**
 * Inserts the starter categories and types for one user, in one transaction.
 * The user row must already exist. Throws (unique constraint) if the user is already seeded.
 */
export function seedUser(db: Db, userId: string, newId: () => string = randomUUID): void {
  db.transaction((tx) => {
    SEED_CATALOG.forEach((cat, catIndex) => {
      const categoryId = newId();
      tx.insert(categories)
        .values({ userId, id: categoryId, name: cat.name, color: cat.color, sortOrder: catIndex, kind: cat.kind })
        .run();
      // Type sort order is global per user so the entry grid has one fixed order.
      const offset = SEED_CATALOG.slice(0, catIndex).reduce((n, c) => n + c.types.length, 0);
      cat.types.forEach((t, i) => {
        tx.insert(expenseTypes)
          .values({ userId, id: newId(), categoryId, name: t.name, icon: t.icon, sortOrder: offset + i })
          .run();
      });
    });
  });
}
