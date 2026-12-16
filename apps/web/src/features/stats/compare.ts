import { daysInMonth, formatKurus, parseMonth, type CompareItem, type CompareResponse, type Comparison } from "@nomi/shared";
import { formatPercent, monthName } from "./format";

export type Basis = "previous" | "average";

export interface RankedRow {
  item: CompareItem;
  cmp: Comparison;
}

export function comparisonOf(item: CompareItem, basis: Basis): Comparison {
  return basis === "previous" ? item.vsPreviousMonth : item.vsAverage3Months;
}

/** The average is only offered when at least one earlier month with history exists. */
export function availableBases(averageMonths: number): Basis[] {
  return averageMonths > 0 ? ["previous", "average"] : ["previous"];
}

/**
 * Every row that has something in either period, biggest change (up or down) first, rows that did not change
 * last; ties by name so the order never jumps.
 */
export function rankChanges(items: readonly CompareItem[], basis: Basis): RankedRow[] {
  const rows: RankedRow[] = [];
  for (const item of items) {
    const cmp = comparisonOf(item, basis);
    if (item.currentMinor === 0 && cmp.baseMinor === 0) continue;
    rows.push({ item, cmp });
  }
  return rows.sort((a, b) => Math.abs(b.cmp.deltaMinor) - Math.abs(a.cmp.deltaMinor) || a.item.name.localeCompare(b.item.name, "tr"));
}

/** Words for one row's change: "₺300,00 fazla", "₺120,00 az", "yeni", "değişmedi". */
export function changeWord(c: Comparison): string {
  if (c.isNew) return "yeni";
  if (c.deltaMinor > 0) return `${formatKurus(c.deltaMinor)} fazla`;
  if (c.deltaMinor < 0) return `${formatKurus(-c.deltaMinor)} az`;
  return "değişmedi";
}

export function changeKind(c: Comparison): "new" | "up" | "down" | "same" {
  if (c.isNew) return "new";
  if (c.deltaMinor > 0) return "up";
  if (c.deltaMinor < 0) return "down";
  return "same";
}

/** Largest positive amount across the rows' two bars: the common scale of the paired bars. Never 0. */
export function pairScale(rows: readonly RankedRow[]): number {
  let max = 1;
  for (const r of rows) max = Math.max(max, r.item.currentMinor, r.cmp.baseMinor);
  return max;
}

/** Bar length in percent: nothing for zero or negative amounts (refunds), a visible sliver for tiny positive ones. */
export function barPercent(valueMinor: number, scaleMinor: number): number {
  if (valueMinor <= 0 || scaleMinor <= 0) return 0;
  return Math.min(100, Math.max(1.5, (valueMinor / scaleMinor) * 100));
}

type SentenceInput = Pick<CompareResponse, "month" | "previousMonth" | "comparedDays" | "averageMonths" | "total">;

function currentLabel(r: SentenceInput, isCurrent: boolean): string {
  if (!isCurrent) return `${monthName(r.month)} ayında`;
  return r.comparedDays === 1 ? "Bu ayın ilk gününde" : `Bu ayın ilk ${r.comparedDays} gününde`;
}

function baseLabel(r: SentenceInput, basis: Basis, isCurrent: boolean): string {
  if (basis === "average") {
    return isCurrent ? `Önceki ${r.averageMonths} ayın ilk ${r.comparedDays} günlük ortalaması` : `Önceki ${r.averageMonths} ayın aylık ortalaması`;
  }
  const prev = monthName(r.previousMonth);
  if (!isCurrent) return `${prev} ayında`;
  const { year, month } = parseMonth(r.previousMonth);
  if (r.comparedDays >= daysInMonth(year, month)) return `${prev} ayının tamamında`;
  return r.comparedDays === 1 ? `${prev} ayının ilk gününde` : `${prev} ayının ilk ${r.comparedDays} gününde`;
}

function amountClause(minor: number): string {
  return minor < 0 ? `iadeler harcamaları ${formatKurus(-minor)} aştı` : `${formatKurus(minor)} harcandı`;
}

function differenceClause(c: Comparison): string {
  if (c.isNew) return "yeni harcama, öncesinde hiç yoktu";
  if (c.deltaMinor === 0) return "değişmedi";
  const pct = c.percent === null ? "" : ` (${formatPercent(Math.abs(c.percent))})`;
  return `${formatKurus(Math.abs(c.deltaMinor))} daha ${c.deltaMinor > 0 ? "fazla" : "az"}${pct}`;
}

/**
 * One plain sentence pair for the whole comparison, in neutral wording (no second person):
 * "Bu ayın ilk 16 gününde ₺4.200,00 harcandı. Kasım ayının ilk 16 gününde ₺3.500,00 idi: ₺700,00 daha fazla (%20)."
 */
export function comparisonSentence(r: SentenceInput, basis: Basis, isCurrent: boolean): string {
  const c = comparisonOf(r.total, basis);
  const cur = r.total.currentMinor;
  if (cur === 0 && c.baseMinor === 0) return "İki dönemde de net harcama ₺0,00.";
  const base = c.baseMinor < 0 ? `net ${formatKurus(c.baseMinor)}` : formatKurus(c.baseMinor);
  return `${currentLabel(r, isCurrent)} ${amountClause(cur)}. ${baseLabel(r, basis, isCurrent)} ${base} idi: ${differenceClause(c)}.`;
}

/** Names of the two bars: "Bu ay" / "Geçen ay (Kasım)", month names for a finished month, or the average. */
export function barLabels(r: Pick<CompareResponse, "month" | "previousMonth" | "averageMonths">, basis: Basis, isCurrent: boolean): { current: string; base: string } {
  return {
    current: isCurrent ? "Bu ay" : monthName(r.month),
    base: basis === "average" ? `Önceki ${r.averageMonths} ayın ortalaması` : isCurrent ? `Geçen ay (${monthName(r.previousMonth)})` : monthName(r.previousMonth),
  };
}
