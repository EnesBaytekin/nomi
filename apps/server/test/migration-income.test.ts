import { IdSchema } from "@nomi/shared";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { listPreMigrateSnapshots, openWithKey, pruneNamedSnapshots, restoreSnapshot } from "../src/backup/index.js";
import { openDatabase } from "../src/db/connection.js";
import type { DbHandle } from "../src/db/connection.js";
import { KEEP_PRE_MIGRATE, MIGRATIONS_FOLDER, runMigrations } from "../src/db/migrate.js";
import { randomKey, tempDir } from "./helpers.js";

const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);

/** A migrations folder containing only 0000_init, to build a database as the previous release left it. */
function v0Folder(): string {
  const dir = path.join(tempDir(), "v0");
  mkdirSync(path.join(dir, "meta"), { recursive: true });
  cpSync(path.join(MIGRATIONS_FOLDER, "0000_init.sql"), path.join(dir, "0000_init.sql"));
  const journal = JSON.parse(
    readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
  ) as { entries: unknown[] };
  writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }));
  return dir;
}

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

interface World0 {
  h: DbHandle;
  path: string;
  key: string;
  backupDir: string;
}

/** A populated, encrypted 0000 database. */
function populatedV0(): World0 {
  const key = randomKey();
  const file = path.join(tempDir(), "data", "nomi.db");
  mkdirSync(path.dirname(file), { recursive: true });
  const h = openDatabase({ path: file, key });
  runMigrations(h.db, { migrationsFolder: v0Folder() }); // fresh: no snapshot target needed
  const s = h.sqlite;
  const user = s.prepare("INSERT INTO users (id,username,password_hash,created_at) VALUES (?,?,'x',0)");
  const cat = s.prepare("INSERT INTO categories (user_id,id,name,color,sort_order,kind) VALUES (?,?,?,?,?,?)");
  const type = s.prepare("INSERT INTO expense_types (user_id,id,category_id,name,icon,sort_order,archived_at) VALUES (?,?,?,?,'x',?,?)");
  const exp = s.prepare(
    "INSERT INTO expenses (user_id,id,type_id,amount_minor,occurred_at,local_date,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,1,2)",
  );
  user.run("alice", "Alice");
  user.run("bob", "bob");
  user.run("carol", "carol");
  s.prepare("INSERT INTO sessions (id,user_id,gen,expires_at,created_at,last_seen_at) VALUES ('s1','alice',0,9,1,1)").run();
  s.prepare("INSERT INTO monthly_incomes (user_id,month,amount_minor) VALUES ('alice','2026-01',500000)").run();
  // alice: her own category "Gelir" (spending!) holding her own type "Ek gelir" plus an archived "Ek gelir (2)".
  cat.run("alice", uid(1), "Gelir", "#111111", 0, "spending");
  type.run("alice", uid(2), uid(1), "Ek gelir", 0, null);
  type.run("alice", uid(3), uid(1), "Ek gelir (2)", 7, 123);
  cat.run("alice", uid(4), "Yatırım", "#222222", 5, "investment");
  type.run("alice", uid(5), uid(4), "Altın", 9, null);
  // bob: archived type "Ek gelir" only; category name free.
  cat.run("bob", uid(11), "Diğer", "#333333", 0, "spending");
  type.run("bob", uid(12), uid(11), "Ek gelir", 0, 5);
  // carol: nothing colliding.
  cat.run("carol", uid(21), "Yeme", "#444444", 3, "spending");
  type.run("carol", uid(22), uid(21), "Yemek", 4, null);
  exp.run("alice", uid(31), uid(2), 1000, 1_700_000_000_000, "2026-01-05", "n1");
  exp.run("alice", uid(32), uid(5), 2500, 1_700_000_100_000, "2026-01-06", null);
  exp.run("bob", uid(33), uid(12), 50, 1_700_000_200_000, "2026-02-01", "n3");
  exp.run("carol", uid(34), uid(22), 99, 1_700_000_300_000, "2026-02-02", null);
  return { h, path: file, key, backupDir: path.join(tempDir(), "backups") };
}

const dump = (h: DbHandle, sql: string) => h.sqlite.prepare(sql).all();
const migrate = (w: World0, now = NOW) => runMigrations(w.h.db, { snapshot: { key: w.key, dir: w.backupDir, now: () => now } });

describe("0001 income entries upgrade", () => {
  it("upgrades a populated encrypted 0000 database without touching existing rows", () => {
    const w = populatedV0();
    const expensesBefore = dump(w.h, "SELECT * FROM expenses ORDER BY id");
    const typesBefore = dump(w.h, "SELECT * FROM expense_types ORDER BY user_id,id");
    const catsBefore = dump(w.h, "SELECT * FROM categories ORDER BY user_id,id");
    const usersBefore = dump(w.h, "SELECT * FROM users ORDER BY id");
    const otherBefore = [dump(w.h, "SELECT * FROM sessions"), dump(w.h, "SELECT * FROM monthly_incomes")];

    const result = migrate(w);
    expect(result.applied).toBe(true);
    expect(result.snapshotPath).toMatch(/pre-migrate-0001_income_entries-20261216-100000\.db$/);

    expect(dump(w.h, "SELECT * FROM expenses ORDER BY id")).toEqual(expensesBefore.map((r) => ({ ...(r as object), direction: "expense" })));
    expect(dump(w.h, "SELECT * FROM users ORDER BY id")).toEqual(usersBefore);
    expect([dump(w.h, "SELECT * FROM sessions"), dump(w.h, "SELECT * FROM monthly_incomes")]).toEqual(otherBefore);
    expect(dump(w.h, "SELECT * FROM categories WHERE kind != 'income' ORDER BY user_id,id")).toEqual(catsBefore);
    const typesAfter = dump(w.h, "SELECT * FROM expense_types ORDER BY user_id,id");
    for (const t of typesBefore) expect(typesAfter).toContainEqual(t);

    // pragmas and indexes
    expect(w.h.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    const indexes = (table: string) => (dump(w.h, `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='${table}' AND name NOT LIKE 'sqlite_%'`) as { name: string }[]).map((i) => i.name).sort();
    expect(indexes("categories")).toEqual(["categories_user_name_unique"]);
    expect(indexes("expenses")).toEqual(["expenses_user_local_date_idx", "expenses_user_occurred_idx", "expenses_user_type_local_date_idx"]);
    expect(indexes("users")).toEqual(["users_username_unique"]);
    expect(indexes("expense_types")).toEqual(["expense_types_user_name_unique"]);
    // username is still case-insensitive
    expect(() => w.h.sqlite.prepare("INSERT INTO users (id,username,password_hash,created_at) VALUES ('x','ALICE','x',0)").run()).toThrow(/UNIQUE/);
    expect(w.h.sqlite.prepare("SELECT id FROM users WHERE username = 'ALICE'").get()).toEqual({ id: "alice" });
    // the categories unique index still works, and the new kind and direction checks hold
    expect(() => w.h.sqlite.prepare("INSERT INTO categories (user_id,id,name,color,sort_order,kind) VALUES ('carol',?,'Yeme','#000000',1,'spending')").run(uid(90))).toThrow(/UNIQUE/);
    expect(() => w.h.sqlite.prepare("INSERT INTO categories (user_id,id,name,color,sort_order,kind) VALUES ('carol',?,'Z','#000000',1,'bogus')").run(uid(91))).toThrow(/CHECK/);
    expect(() => w.h.sqlite.prepare("UPDATE expenses SET direction = 'bogus' WHERE id = ?").run(uid(31))).toThrow(/CHECK/);
    // foreign keys on and RESTRICT enforced
    expect(() => w.h.sqlite.prepare("DELETE FROM categories WHERE user_id='alice' AND id = ?").run(uid(4))).toThrow(/FOREIGN KEY/);
    expect(() => w.h.sqlite.prepare("DELETE FROM expense_types WHERE user_id='alice' AND id = ?").run(uid(2))).toThrow(/FOREIGN KEY/);
    expect(() => w.h.sqlite.prepare("INSERT INTO expense_types (user_id,id,category_id,name,icon,sort_order) VALUES ('alice',?,?,'q','x',1)").run(uid(92), uid(404))).toThrow(/FOREIGN KEY/);
    expect(dump(w.h, "PRAGMA foreign_key_check")).toEqual([]);
    expect(dump(w.h, "SELECT name FROM sqlite_master WHERE name LIKE '\\_\\_%' ESCAPE '\\' AND name != '__drizzle_migrations'")).toEqual([]);
  });

  it("backfills Gelir/Ek gelir per user, suffixing on collisions (archived types count) and never converting user rows", () => {
    const w = populatedV0();
    migrate(w);
    const income = (u: string) =>
      w.h.sqlite
        .prepare("SELECT c.id AS cid, c.name AS cname, c.color, c.sort_order AS csort, t.id AS tid, t.name AS tname, t.sort_order AS tsort, t.archived_at AS arch, t.icon FROM categories c JOIN expense_types t ON t.user_id=c.user_id AND t.category_id=c.id WHERE c.user_id=? AND c.kind='income'")
        .all(u) as { cid: string; cname: string; color: string; csort: number; tid: string; tname: string; tsort: number; arch: number | null; icon: string }[];
    const a = income("alice");
    const b = income("bob");
    const c = income("carol");
    expect([a.length, b.length, c.length]).toEqual([1, 1, 1]);
    // alice owns category "Gelir" (kept as spending) and types "Ek gelir" and "Ek gelir (2)" -> "(3)" for the type, "(2)" for the category.
    expect([a[0]!.cname, a[0]!.tname]).toEqual(["Gelir (2)", "Ek gelir (3)"]);
    expect(w.h.sqlite.prepare("SELECT kind FROM categories WHERE user_id='alice' AND name='Gelir'").get()).toEqual({ kind: "spending" });
    expect([b[0]!.cname, b[0]!.tname]).toEqual(["Gelir", "Ek gelir (2)"]); // bob's archived type collides
    expect([c[0]!.cname, c[0]!.tname]).toEqual(["Gelir", "Ek gelir"]);
    // sort orders: max + 1 per user
    expect([a[0]!.csort, b[0]!.csort, c[0]!.csort]).toEqual([6, 1, 4]);
    expect([a[0]!.tsort, b[0]!.tsort, c[0]!.tsort]).toEqual([10, 1, 5]);
    for (const r of [a[0]!, b[0]!, c[0]!]) {
      expect(r.arch).toBeNull();
      expect(r.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(IdSchema.safeParse(r.cid).success).toBe(true);
      expect(IdSchema.safeParse(r.tid).success).toBe(true);
    }
    const ids = [a[0]!.cid, a[0]!.tid, b[0]!.cid, b[0]!.tid, c[0]!.cid, c[0]!.tid];
    expect(new Set(ids).size).toBe(6);
  });

  it("is a no-op on rerun and takes only one snapshot", () => {
    const w = populatedV0();
    migrate(w);
    const before = dump(w.h, "SELECT * FROM categories ORDER BY user_id,id");
    const again = migrate(w, NOW + 60_000);
    expect(again).toEqual({ applied: false, snapshotPath: null });
    expect(dump(w.h, "SELECT * FROM categories ORDER BY user_id,id")).toEqual(before);
    expect(dump(w.h, "SELECT count(*) AS n FROM __drizzle_migrations")).toEqual([{ n: 2 }]);
    expect(readdirSync(w.backupDir)).toHaveLength(1);
  });

  it("a fresh database takes no snapshot and does not even need a backup dir", () => {
    const key = randomKey();
    const h = openDatabase({ path: path.join(tempDir(), "fresh.db"), key });
    const backupDir = path.join(tempDir(), "backups");
    const r = runMigrations(h.db, { snapshot: { key, dir: backupDir, now: () => NOW } });
    expect(r).toEqual({ applied: true, snapshotPath: null });
    expect(existsSync(backupDir)).toBe(false);
    expect(h.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    h.close();
  });

  it("an injected foreign key violation rolls everything back, turns FKs back on, and the snapshot is restorable", () => {
    const w = populatedV0();
    w.h.sqlite.pragma("foreign_keys = OFF");
    w.h.sqlite.prepare("INSERT INTO expenses (user_id,id,type_id,amount_minor,occurred_at,local_date,created_at,updated_at) VALUES ('alice',?,?,5,1,'2026-01-01',1,1)").run(uid(60), uid(404));
    w.h.sqlite.pragma("foreign_keys = ON");
    const catsBefore = dump(w.h, "SELECT * FROM categories ORDER BY user_id,id");

    expect(() => migrate(w)).toThrow();
    expect(w.h.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(dump(w.h, "SELECT * FROM categories ORDER BY user_id,id")).toEqual(catsBefore);
    expect(dump(w.h, "SELECT count(*) AS n FROM __drizzle_migrations")).toEqual([{ n: 1 }]);
    expect((dump(w.h, "PRAGMA table_info(expenses)") as { name: string }[]).map((c) => c.name)).not.toContain("direction");
    expect(dump(w.h, "SELECT name FROM sqlite_master WHERE name IN ('__fk_guard','__new_categories')")).toEqual([]);

    const snaps = listPreMigrateSnapshots(w.backupDir);
    expect(snaps).toHaveLength(1);
    // Rollback = restore the pre-migrate snapshot over the database.
    w.h.close();
    restoreSnapshot({ snapshotPath: snaps[0]!.path, dbPath: w.path, backupDir: w.backupDir, key: w.key, now: NOW + 1000 });
    const restored = openWithKey(w.path, w.key);
    expect(restored.prepare("SELECT count(*) AS n FROM categories").get()).toEqual({ n: catsBefore.length });
    restored.close();
  });

  it("a snapshot failure blocks the migration before the database is touched", () => {
    const w = populatedV0();
    const blocker = path.join(tempDir(), "file");
    writeFileSync(blocker, "x");
    expect(() => runMigrations(w.h.db, { snapshot: { key: w.key, dir: path.join(blocker, "sub"), now: () => NOW } })).toThrow();
    expect(dump(w.h, "SELECT count(*) AS n FROM __drizzle_migrations")).toEqual([{ n: 1 }]);
    expect((dump(w.h, "PRAGMA table_info(expenses)") as { name: string }[]).map((c) => c.name)).not.toContain("direction");
    // Without any snapshot target an existing database is not migrated either.
    expect(() => runMigrations(w.h.db)).toThrow(/snapshot/);
    expect(dump(w.h, "SELECT count(*) AS n FROM __drizzle_migrations")).toEqual([{ n: 1 }]);
    expect(w.h.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it("keeps only the newest pre-migrate snapshots and lists them", () => {
    const w = populatedV0();
    mkdirSync(w.backupDir, { recursive: true });
    for (const stamp of ["20260101-000000", "20260102-000000", "20260103-000000", "20260104-000000"]) {
      writeFileSync(path.join(w.backupDir, `pre-migrate-0000_init-${stamp}.db`), "x");
    }
    writeFileSync(path.join(w.backupDir, "nomi-20260101-000000.db"), "x");
    migrate(w);
    expect(listPreMigrateSnapshots(w.backupDir).map((s) => s.name.slice(-18, -3))).toEqual(["20261216-100000", "20260104-000000", "20260103-000000"]);
    expect(KEEP_PRE_MIGRATE).toBe(3);
    expect(existsSync(path.join(w.backupDir, "nomi-20260101-000000.db"))).toBe(true);
    expect(pruneNamedSnapshots(listPreMigrateSnapshots(w.backupDir), 3)).toEqual([]);
  });

  it("the new journal entry is newer than the previous one", () => {
    const { entries } = JSON.parse(
      readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
    ) as { entries: { when: number }[] };
    for (let i = 1; i < entries.length; i++) expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
  });
});
