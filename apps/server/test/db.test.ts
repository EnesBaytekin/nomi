import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { DatabaseKeyError, openDatabase } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrate.js";
import { categories, expenses, expenseTypes, monthlyIncomes } from "../src/db/schema.js";
import { SEED_CATALOG, seedUser } from "../src/db/seed.js";
import { createTestDb, insertUser, randomKey, tempDir } from "./helpers.js";

describe("encryption", () => {
  it("rejects missing and wrong keys, header is not plaintext", () => {
    const h = createTestDb();
    insertUser(h, "u1");
    h.sqlite.pragma("wal_checkpoint(TRUNCATE)");
    h.close();

    // Header must not be the plaintext SQLite magic.
    const fd = openSync(h.path, "r");
    const head = Buffer.alloc(16);
    readSync(fd, head, 0, 16, 0);
    closeSync(fd);
    expect(head.toString("latin1")).not.toContain("SQLite format 3");

    // No key at all.
    const raw = new Database(h.path);
    expect(() => raw.prepare("SELECT count(*) FROM sqlite_master").get()).toThrow();
    raw.close();

    // Wrong key.
    expect(() => openDatabase({ path: h.path, key: randomKey() })).toThrow(DatabaseKeyError);
    // Malformed key.
    expect(() => openDatabase({ path: h.path, key: "short" })).toThrow(DatabaseKeyError);

    // Correct key works and data survives.
    const again = openDatabase({ path: h.path, key: h.key });
    expect(again.sqlite.prepare("SELECT count(*) AS n FROM users").get()).toEqual({ n: 1 });
    expect(again.sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(again.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    again.close();
  });

  it("does not leak row data in the file", () => {
    const h = createTestDb();
    insertUser(h, "u1", "very-recognizable-username");
    h.sqlite.pragma("wal_checkpoint(TRUNCATE)");
    h.close();
    expect(readFileSync(h.path).includes("very-recognizable-username")).toBe(false);
  });

  it("refuses a plaintext database created without a key", () => {
    const file = path.join(tempDir(), "plain.db");
    const plain = new Database(file);
    plain.exec("CREATE TABLE t(x)");
    plain.close();
    expect(() => openDatabase({ path: file, key: randomKey() })).toThrow(DatabaseKeyError);
  });
});

describe("constraints", () => {
  const ids = (h: ReturnType<typeof createTestDb>) => {
    insertUser(h, "alice");
    insertUser(h, "bob");
    seedUser(h.db, "alice");
    seedUser(h.db, "bob");
    const aliceType = h.db.select().from(expenseTypes).where(eq(expenseTypes.userId, "alice")).all()[0]!;
    const bobType = h.db.select().from(expenseTypes).where(eq(expenseTypes.userId, "bob")).all()[0]!;
    const aliceCat = h.db.select().from(categories).where(eq(categories.userId, "alice")).all()[0]!;
    return { aliceType, bobType, aliceCat };
  };
  const exp = (userId: string, typeId: string, over: Partial<typeof expenses.$inferInsert> = {}) => ({
    userId,
    id: crypto.randomUUID(),
    typeId,
    amountMinor: 100,
    occurredAt: 0,
    localDate: "1970-01-01",
    createdAt: 0,
    updatedAt: 0,
    ...over,
  });

  it("enforces foreign keys and composite cross-user keys", () => {
    const h = createTestDb();
    const { aliceType, bobType, aliceCat } = ids(h);

    // Valid insert.
    h.db.insert(expenses).values(exp("alice", aliceType.id)).run();
    // Unknown type.
    expect(() => h.db.insert(expenses).values(exp("alice", "nope")).run()).toThrow(/FOREIGN KEY/);
    // Another user's type.
    expect(() => h.db.insert(expenses).values(exp("alice", bobType.id)).run()).toThrow(/FOREIGN KEY/);
    // Type pointing at another user's category.
    expect(() =>
      h.db
        .insert(expenseTypes)
        .values({ userId: "bob", id: "x", categoryId: aliceCat.id, name: "Zzz", icon: "z", sortOrder: 99 })
        .run(),
    ).toThrow(/FOREIGN KEY/);
    // Session/category/income for unknown user.
    expect(() =>
      h.db.insert(monthlyIncomes).values({ userId: "ghost", month: "2026-01", amountMinor: 1 }).run(),
    ).toThrow(/FOREIGN KEY/);
    // RESTRICT: used type and non-empty category cannot be deleted.
    expect(() => h.db.delete(expenseTypes).where(eq(expenseTypes.id, aliceType.id)).run()).toThrow(/FOREIGN KEY/);
    expect(() => h.db.delete(categories).where(and(eq(categories.userId, "alice"), eq(categories.id, aliceCat.id))).run()).toThrow(/FOREIGN KEY/);
  });

  it("enforces checks and uniqueness", () => {
    const h = createTestDb();
    const { aliceType } = ids(h);
    expect(() => h.db.insert(expenses).values(exp("alice", aliceType.id, { amountMinor: 0 })).run()).toThrow(/CHECK/);
    expect(() => h.db.insert(expenses).values(exp("alice", aliceType.id, { amountMinor: -5 })).run()).toThrow(/CHECK/);
    const dup = exp("alice", aliceType.id);
    h.db.insert(expenses).values(dup).run();
    expect(() => h.db.insert(expenses).values(dup).run()).toThrow(/UNIQUE|PRIMARY/);
    expect(() =>
      h.db.insert(categories).values({ userId: "alice", id: "k", name: "Dijital", color: "#000000", sortOrder: 9, kind: "spending" }).run(),
    ).toThrow(/UNIQUE/);
    expect(() =>
      h.db.insert(categories).values({ userId: "alice", id: "k2", name: "Yeni", color: "#000000", sortOrder: 9, kind: "other" as never }).run(),
    ).toThrow(/CHECK/);
    expect(() => h.db.insert(monthlyIncomes).values({ userId: "alice", month: "2026-01", amountMinor: -1 }).run()).toThrow(/CHECK/);
    // Usernames are case-insensitive unique, and lookups ignore case.
    insertUser(h, "carol", "Carol");
    expect(() => insertUser(h, "carol2", "CAROL")).toThrow(/UNIQUE/);
    expect(h.sqlite.prepare("SELECT id FROM users WHERE username = 'cArOl'").get()).toEqual({ id: "carol" });
  });

  it("has the documented indexes", () => {
    const h = createTestDb();
    const idx = (table: string) =>
      (h.sqlite.prepare(`PRAGMA index_list(${table})`).all() as { name: string }[]).map((r) => r.name);
    expect(idx("expenses")).toEqual(
      expect.arrayContaining(["expenses_user_local_date_idx", "expenses_user_type_local_date_idx", "expenses_user_occurred_idx"]),
    );
    expect(idx("sessions")).toContain("sessions_user_id_idx");
    const cols = h.sqlite.prepare("PRAGMA index_xinfo(expenses_user_occurred_idx)").all() as { name: string | null; desc: number; key: number }[];
    expect(cols.filter((c) => c.key).map((c) => [c.name, c.desc])).toEqual([["user_id", 0], ["occurred_at", 1], ["id", 0]]);
  });
});

describe("migrations and seed", () => {
  it("migrations are repeatable", () => {
    const h = createTestDb();
    const count = () => h.sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get();
    const before = count();
    runMigrations(h.db);
    runMigrations(h.db);
    expect(count()).toEqual(before);
    const tables = (h.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(["users", "sessions", "categories", "expense_types", "expenses", "monthly_incomes"]));
  });

  it("seed matches the architecture doc", () => {
    const h = createTestDb();
    insertUser(h, "alice");
    insertUser(h, "bob");
    seedUser(h.db, "alice");
    seedUser(h.db, "bob");
    const expected = [
      ["Yeme İçme", "spending", ["Yemek", "Abur cubur"]],
      ["Ulaşım ve Seyahat", "spending", ["Ulaşım", "Konaklama"]],
      ["Dijital", "spending", ["Yapay zeka", "Sunucu", "Telefon"]],
      ["Kişisel ve Sosyal", "spending", ["Kişisel", "Eğlence", "Hediye"]],
      ["Yatırım", "investment", ["Altın", "Borsa"]],
      ["Gelir", "income", ["Ek gelir"]],
    ] as const;
    for (const user of ["alice", "bob"]) {
      const cats = h.db.select().from(categories).where(eq(categories.userId, user)).orderBy(categories.sortOrder).all();
      const types = h.db.select().from(expenseTypes).where(eq(expenseTypes.userId, user)).orderBy(expenseTypes.sortOrder).all();
      expect(cats.map((c) => [c.name, c.kind])).toEqual(expected.map((e) => [e[0], e[1]]));
      expect(types.map((t) => t.name)).toEqual(expected.flatMap((e) => [...e[2]]));
      for (const c of cats) {
        const want = expected.find((e) => e[0] === c.name)![2];
        expect(types.filter((t) => t.categoryId === c.id).map((t) => t.name)).toEqual([...want]);
      }
      expect(types.every((t) => t.archivedAt === null)).toBe(true);
    }
    expect(SEED_CATALOG).toHaveLength(6);
    // Seeding twice for the same user is rejected, not duplicated.
    expect(() => seedUser(h.db, "alice")).toThrow(/UNIQUE/);
    expect(h.db.select().from(categories).where(eq(categories.userId, "alice")).all()).toHaveLength(6);
  });
});
