import type { CompareItem, CompareResponse, Comparison } from "@nomi/shared";
import { dayMonthLabel, monthName } from "./format";

export type Basis = "previous" | "average";

export interface RankedRow {
  item: CompareItem;
  cmp: Comparison;
}

export function comparisonOf(item: CompareItem, basis: Basis): Comparison {
  return basis === "previous" ? item.vsPreviousMonth : item.vsAverage3Months;
}

/**
 * Splits items into increases (largest first) and decreases (largest drop first) against the chosen basis.
 * Rows with nothing in either period, and rows that did not change, are left out; `unchanged` counts the latter.
 */
export function rankItems(items: readonly CompareItem[], basis: Basis) {
  const increases: RankedRow[] = [];
  const decreases: RankedRow[] = [];
  let unchanged = 0;
  for (const item of items) {
    const cmp = comparisonOf(item, basis);
    if (item.currentMinor === 0 && cmp.baseMinor === 0) continue;
    if (cmp.deltaMinor > 0) increases.push({ item, cmp });
    else if (cmp.deltaMinor < 0) decreases.push({ item, cmp });
    else unchanged++;
  }
  increases.sort((a, b) => b.cmp.deltaMinor - a.cmp.deltaMinor || a.item.name.localeCompare(b.item.name, "tr"));
  decreases.sort((a, b) => a.cmp.deltaMinor - b.cmp.deltaMinor || a.item.name.localeCompare(b.item.name, "tr"));
  return { increases, decreases, unchanged };
}

/** "son 2 ayın ortalaması", or null when no month is eligible (averageMonths 0): the average is then hidden. */
export function averageLabel(averageMonths: number): string | null {
  if (averageMonths <= 0) return null;
  return `son ${averageMonths} ayın ortalaması`;
}

/** Plain-language statement of which days are being compared. */
export function comparedPeriodText(r: Pick<CompareResponse, "month" | "previousMonth" | "comparedDays">, isCurrentMonth: boolean): string {
  const cur = monthName(r.month);
  const prev = monthName(r.previousMonth);
  if (!isCurrentMonth) return `${cur} ayının tamamı, ${prev} ayının tamamıyla karşılaştırılır.`;
  const last = `${r.month}-${String(r.comparedDays).padStart(2, "0")}`;
  const prevLast = `${r.previousMonth}-${String(r.comparedDays).padStart(2, "0")}`;
  return `Aynı günler karşılaştırılır: ${dayMonthLabel(`${r.month}-01`)} – ${dayMonthLabel(last)} ile ${dayMonthLabel(`${r.previousMonth}-01`)} – ${dayMonthLabel(prevLast)}.`;
}

/** Short change text: "yeni", "%12,5" style handled by caller; here only the classification. */
export function changeKind(c: Comparison): "new" | "up" | "down" | "same" {
  if (c.isNew) return "new";
  if (c.deltaMinor > 0) return "up";
  if (c.deltaMinor < 0) return "down";
  return "same";
}
