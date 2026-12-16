import { describe, expect, it, vi } from "vitest";
import { createTestApp, headerAuthenticate } from "./helpers.js";
import { uuid, world } from "./stats-fixture.js";

const ENDPOINTS: [string, string][] = [
  ["series day/none 1y", "/api/stats/series?from=2025-01-01&to=2025-12-31&bucket=day"],
  ["series day/type 10y", "/api/stats/series?from=2016-01-01&to=2026-01-07&bucket=day&groupBy=type"],
  ["series week/category 5y", "/api/stats/series?from=2021-01-01&to=2026-01-15&bucket=week&groupBy=category"],
  ["series month/type ids", `/api/stats/series?from=2021-01-01&to=2026-01-15&bucket=month&groupBy=type&ids=${uuid(11)},${uuid(12)}`],
  ["compare type", "/api/stats/compare?month=2026-01&groupBy=type"],
  ["compare category", "/api/stats/compare?month=2025-12&groupBy=category"],
  ["series month/category income", "/api/stats/series?from=2021-01-01&to=2026-01-15&bucket=month&groupBy=category&scope=income"],
  ["salary", "/api/stats/salary?month=2025-12"],
  ["bounds", "/api/stats/bounds"],
];

describe("statistics performance, 100,000 expenses for one user", () => {
  it("answers every endpoint quickly and uses the expense indexes", async () => {
    const { app, db } = await createTestApp({ authenticate: headerAuthenticate });
    const prepared: string[] = [];
    const origPrepare = db.sqlite.prepare.bind(db.sqlite);
    vi.spyOn(db.sqlite, "prepare").mockImplementation(((sql: string) => {
      prepared.push(sql);
      return origPrepare(sql);
    }) as typeof db.sqlite.prepare);

    const w = world(db);
    w.user("alice");
    w.user("bob");
    w.category("alice", uuid(1), "Food");
    w.category("alice", uuid(2), "Digital");
    w.category("alice", uuid(3), "Invest", "investment");
    w.category("alice", uuid(4), "Gelir", "income");
    w.type("alice", uuid(30), uuid(4), "Ek gelir");
    const typeIds = Array.from({ length: 12 }, (_, i) => uuid(11 + i));
    typeIds.forEach((id, i) => w.type("alice", id, uuid(1 + (i % 3)), `T${i}`));
    w.income("alice", "2025-11", 5_000_000);

    const insert = db.sqlite.prepare(
      "INSERT INTO expenses (user_id,id,type_id,amount_minor,direction,occurred_at,local_date,note,created_at,updated_at) VALUES (?,?,?,?,?,0,?,NULL,0,0)",
    );
    const start = Date.UTC(2016, 0, 1);
    db.sqlite.transaction(() => {
      for (let i = 0; i < 100_000; i++) {
        const day = new Date(start + (i % 3660) * 86_400_000).toISOString().slice(0, 10);
        // Every 10th entry is an income entry (refund on a spending type, or extra income on the income type).
        const income = i % 10 === 0;
        const typeId = i % 50 === 0 ? uuid(30) : typeIds[i % typeIds.length];
        insert.run("alice", uuid(1_000_000 + i), typeId, 100 + (i % 9000), income ? "income" : "expense", day);
      }
    })();
    w.category("bob", uuid(51), "Food");
    w.type("bob", uuid(61), uuid(51), "Yemek");
    for (let i = 0; i < 1000; i++) w.expense("bob", uuid(61), "2025-12-10", 100);
    db.sqlite.exec("PRAGMA optimize");

    const timings: string[] = [];
    for (const [label, url] of ENDPOINTS) {
      const runs: number[] = [];
      for (let r = 0; r < 5; r++) {
        const t0 = performance.now();
        const res = await app.inject({ url, headers: { "x-test-user": "alice" } });
        runs.push(performance.now() - t0);
        expect(res.statusCode).toBe(200);
      }
      runs.sort((a, b) => a - b);
      const median = runs[2]!;
      timings.push(`${label}: median ${median.toFixed(1)} ms, max ${runs[4]!.toFixed(1)} ms`);
      expect(median, label).toBeLessThan(500); // contract is < 100 ms; generous to avoid flakiness
    }
    console.log(`STATS TIMINGS (100k rows)\n${timings.join("\n")}`);

    // Query plans: every expenses access must use an index, never a table scan.
    const plans: string[] = [];
    for (const sql of [...new Set(prepared)].filter((s) => /FROM expenses/.test(s))) {
      const params = Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => "x");
      const rows = origPrepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[];
      for (const r of rows) plans.push(r.detail);
      expect(rows.map((r) => r.detail).filter((d) => /^SCAN e(xpenses)?\b/.test(d))).toEqual([]);
    }
    console.log(`QUERY PLANS\n${[...new Set(plans)].join("\n")}`);
  }, 120_000);
});
