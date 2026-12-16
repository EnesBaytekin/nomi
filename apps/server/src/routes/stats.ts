import {
  CompareQuerySchema,
  SalaryQuerySchema,
  SeriesQuerySchema,
  STATS_MAX_RANGE_DAYS,
  bucketStarts,
  clampDayInMonth,
  diffDays,
  localDateForInstant,
  monthEnd,
  monthOf,
  monthStart,
  parseLocalDate,
  parseMonth,
  daysInMonth,
  shiftMonth,
} from "@nomi/shared";
import type {
  Comparison,
  CompareItem,
  CompareResponse,
  SalaryCategoryAmount,
  SalaryResponse,
  SeriesItem,
  SeriesResponse,
} from "@nomi/shared";
import type { FastifyPluginAsync } from "fastify";
import { authOf } from "../auth/hook.js";
import type { Db } from "../db/connection.js";
import { AppError } from "../errors.js";
import { parseQuery } from "../http/validate.js";
import * as repo from "../repositories/stats.js";

/**
 * /stats/*. Unknown ids and ids of other users give 404 (same as every other resource), never a name.
 */
export const statsRoutes: FastifyPluginAsync = async (app) => {
  const { db, clock } = app.nomi;

  app.get("/stats/series", { preHandler: app.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const q = parseQuery(SeriesQuerySchema, req);
    if (diffDays(q.from, q.to) + 1 > STATS_MAX_RANGE_DAYS) {
      throw new AppError("VALIDATION_ERROR", {
        details: [{ path: "to", message: `Aralık en fazla ${STATS_MAX_RANGE_DAYS} gün olabilir.` }],
      });
    }
    return buildSeries(db, userId, q);
  });

  app.get("/stats/compare", { preHandler: app.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const q = parseQuery(CompareQuerySchema, req);
    const today = localDateForInstant(clock.now(), repo.getUserTimezone(db, userId));
    return buildCompare(db, userId, q, today);
  });

  app.get("/stats/bounds", { preHandler: app.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    return { firstDate: repo.firstEntryDate(db, userId) };
  });

  app.get("/stats/salary", { preHandler: app.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const q = parseQuery(SalaryQuerySchema, req);
    return buildSalary(db, userId, q.month);
  });
};

const byAmountDesc = (a: { amount: number; name: string; id: string }, b: { amount: number; name: string; id: string }) =>
  b.amount - a.amount || cmp(a.name, b.name) || cmp(a.id, b.id);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function requireOwnedItems(db: Db, userId: string, kind: "type" | "category", ids: string[]): repo.ItemInfo[] {
  const unique = [...new Set(ids)];
  const found = new Map(repo.findItems(db, userId, kind, unique).map((i) => [i.id, i]));
  return unique.map((id) => {
    const item = found.get(id);
    if (!item) throw new AppError("NOT_FOUND");
    return item;
  });
}

function buildSeries(
  db: Db,
  userId: string,
  q: ReturnType<typeof SeriesQuerySchema.parse>,
): SeriesResponse {
  const buckets = bucketStarts(q.from, q.to, q.bucket);
  const index = new Map(buckets.map((b, i) => [b, i]));
  const zeros = () => new Array<number>(buckets.length).fill(0);
  const requested =
    q.groupBy !== "none" && q.ids && q.ids.length > 0
      ? requireOwnedItems(db, userId, q.groupBy, q.ids)
      : null;

  const rows = repo.seriesRows(db, userId, {
    from: q.from,
    to: q.to,
    bucket: q.bucket,
    groupBy: q.groupBy,
    scope: q.scope,
    ...(requested ? { ids: requested.map((i) => i.id) } : {}),
  });

  const map = new Map<string, SeriesItem>();
  if (requested) {
    for (const i of requested) map.set(i.id, { id: i.id, name: i.name, color: i.color, amounts: zeros(), totalMinor: 0 });
  } else if (q.groupBy === "none") {
    map.set("", { id: null, name: null, color: null, amounts: zeros(), totalMinor: 0 });
  }
  for (const r of rows) {
    const key = r.id ?? "";
    let item = map.get(key);
    if (!item) {
      item = { id: r.id, name: r.name, color: r.color, amounts: zeros(), totalMinor: 0 };
      map.set(key, item);
    }
    item.amounts[index.get(r.bucket)!]! += r.amount;
    item.totalMinor += r.amount;
  }

  const series = [...map.values()];
  if (!requested && q.groupBy !== "none") {
    series.sort((a, b) =>
      byAmountDesc(
        { amount: a.totalMinor, name: a.name ?? "", id: a.id ?? "" },
        { amount: b.totalMinor, name: b.name ?? "", id: b.id ?? "" },
      ),
    );
  }
  const totals = zeros();
  for (const s of series) s.amounts.forEach((v, i) => (totals[i]! += v));
  return { from: q.from, to: q.to, bucket: q.bucket, groupBy: q.groupBy, buckets, totals, series };
}

function compareValues(current: number, base: number): Comparison {
  const deltaMinor = current - base;
  const percent = base <= 0 ? null : Math.round((deltaMinor / base) * 1000) / 10 + 0;
  return { baseMinor: base, deltaMinor, percent, isNew: base === 0 && current > 0 };
}

/** Whole-kuruş average of `sum` over `n` months, rounded half up; 0 when n is 0. */
const avgOf = (sum: number, n: number) => (n === 0 ? 0 : Math.floor((2 * sum + n) / (2 * n)));

function buildCompare(
  db: Db,
  userId: string,
  q: ReturnType<typeof CompareQuerySchema.parse>,
  today: string,
): CompareResponse {
  const currentMonth = monthOf(today);
  if (q.month > currentMonth) {
    throw new AppError("VALIDATION_ERROR", {
      details: [{ path: "month", message: "Gelecekteki bir ay karşılaştırılamaz." }],
    });
  }
  const { year, month: m } = parseMonth(q.month);
  const comparedDays = q.month === currentMonth ? parseLocalDate(today).day : daysInMonth(year, m);

  const requested = q.ids && q.ids.length > 0 ? requireOwnedItems(db, userId, q.groupBy, q.ids) : null;
  if (requested?.some((i) => i.kind !== "spending")) {
    throw new AppError("VALIDATION_ERROR", {
      details: [{ path: "ids", message: "Karşılaştırma yalnızca harcama içindir." }],
    });
  }

  // `month` itself and, for the current month, its base months count days 1..comparedDays (clamped to each length).
  // For a finished month the base months count in full.
  const isCurrent = q.month === currentMonth;
  const range = (month: string) => ({
    from: monthStart(month),
    to: month === q.month || isCurrent ? clampDayInMonth(month, comparedDays) : monthEnd(month),
  });
  const sumsFor = (month: string) => {
    const r = range(month);
    const m2 = new Map<string, repo.ItemAmountRow>();
    for (const row of repo.itemTotals(db, userId, q.groupBy, r.from, r.to)) if (row.kind === "spending") m2.set(row.id, row);
    return m2;
  };
  const prevMonth = shiftMonth(q.month, -1);
  const first = repo.firstExpenseDate(db, userId);
  const startMonth = first === null ? null : monthOf(first);
  const avgMonthList = [prevMonth, shiftMonth(q.month, -2), shiftMonth(q.month, -3)].filter(
    (mo) => startMonth !== null && mo >= startMonth,
  );
  const averageMonths = avgMonthList.length;
  const cur = sumsFor(q.month);
  const prev = sumsFor(prevMonth);
  const avgSources = avgMonthList.map((mo) => (mo === prevMonth ? prev : sumsFor(mo)));

  const ids = requested
    ? requested.map((i) => i.id)
    : [...new Set([...cur.keys(), ...prev.keys(), ...avgSources.flatMap((o) => [...o.keys()])])];
  const meta = new Map<string, { name: string; color: string }>();
  for (const i of requested ?? []) meta.set(i.id, i);
  for (const src of [cur, prev, ...avgSources]) for (const [id, r] of src) if (!meta.has(id)) meta.set(id, r);

  const make = (id: string | null, name: string, color: string | null, c: number, p: number, avgSum: number): CompareItem => ({
    id,
    name,
    color,
    currentMinor: c,
    vsPreviousMonth: compareValues(c, p),
    vsAverage3Months: compareValues(c, avgOf(avgSum, averageMonths)),
  });
  const amountOf = (src: Map<string, repo.ItemAmountRow>, id: string) => src.get(id)?.amount ?? 0;

  const items = ids.map((id) => {
    const mt = meta.get(id)!;
    return make(id, mt.name, mt.color, amountOf(cur, id), amountOf(prev, id), avgSources.reduce((s, o) => s + amountOf(o, id), 0));
  });
  items.sort(
    (a, b) =>
      b.vsPreviousMonth.deltaMinor - a.vsPreviousMonth.deltaMinor ||
      b.currentMinor - a.currentMinor ||
      cmp(a.name, b.name) ||
      cmp(a.id ?? "", b.id ?? ""),
  );

  const totalOf = (month: string) => {
    const r = range(month);
    return repo.spendingTotal(db, userId, r.from, r.to);
  };
  const total = make(
    null,
    "Toplam",
    null,
    totalOf(q.month),
    totalOf(prevMonth),
    avgMonthList.reduce((s, mo) => s + totalOf(mo), 0),
  );
  return { month: q.month, previousMonth: prevMonth, comparedDays, averageMonths, groupBy: q.groupBy, total, items };
}

function buildSalary(db: Db, userId: string, month: string): SalaryResponse {
  const income = repo.effectiveIncome(db, userId, month);
  const rows = repo.itemTotals(db, userId, "category", monthStart(month), monthEnd(month));
  const toAmount = (r: repo.ItemAmountRow): SalaryCategoryAmount => ({
    categoryId: r.id,
    name: r.name,
    color: r.color,
    kind: r.kind,
    amountMinor: r.amount,
  });
  const ofKind = (kind: string) => rows.filter((r) => r.kind === kind);
  // Totals are summed over every row first; only the listed rows drop zeros (negatives are kept).
  const total = (kind: string) => ofKind(kind).reduce((s, r) => s + r.amount, 0);
  const list = (kind: string) =>
    ofKind(kind)
      .filter((r) => r.amount !== 0)
      .sort(byAmountDesc)
      .map(toAmount);
  const spendingMinor = total("spending");
  const investmentMinor = total("investment");
  const extraIncomeMinor = total("income");
  const salaryMinor = income?.amountMinor ?? null;
  const remainderMinor =
    salaryMinor === null && extraIncomeMinor === 0
      ? null
      : (salaryMinor ?? 0) + extraIncomeMinor - spendingMinor - investmentMinor;
  return {
    month,
    salaryMinor,
    salarySourceMonth: income?.month ?? null,
    spendingByCategory: list("spending"),
    investmentByCategory: list("investment"),
    incomeByCategory: list("income"),
    spendingMinor,
    investmentMinor,
    extraIncomeMinor,
    remainderMinor,
    overspentMinor: remainderMinor === null ? 0 : Math.max(0, -remainderMinor),
  };
}
