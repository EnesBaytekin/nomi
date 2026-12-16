import type { SalaryCategoryAmount, SalaryResponse } from "@nomi/shared";

export interface SalarySegment {
  key: string;
  label: string;
  /** Category colour from the data; null for the neutral remainder. */
  color: string | null;
  /** Always positive: only things that were spent are drawn as bars. */
  amountMinor: number;
  part: "spending" | "investment" | "remainder";
}

/** A category whose net is negative (refunds exceeded spending). Listed, never drawn as a bar. */
export interface SalaryCredit {
  key: string;
  label: string;
  color: string;
  /** Positive amount that came back. */
  amountMinor: number;
  part: "spending" | "investment";
}

export interface IncomeRow {
  key: string;
  label: string;
  /** Signed: a negative net on an income category is shown with its minus. */
  amountMinor: number;
}

/** "no-income": no salary and no extra income, so there is nothing to measure against. */
export type SalaryState = "no-income" | "ok" | "over";

export interface SalaryView {
  state: SalaryState;
  segments: SalarySegment[];
  credits: SalaryCredit[];
  creditsMinor: number;
  incomeRows: IncomeRow[];
  /** Salary + extra income (a missing salary counts 0); may be negative in odd data. */
  totalIncomeMinor: number;
  remainderMinor: number | null;
  overspentMinor: number;
  /** Bar width stands for: positive spending + investment + remainder (= income + credits when not overspent). */
  scaleMinor: number;
  /** Where the available money ends on the bar (0..1) when overspent, else null. */
  incomeMark: number | null;
  carriedFrom: string | null;
}

function split(rows: readonly SalaryCategoryAmount[], part: "spending" | "investment") {
  const segments: SalarySegment[] = [];
  const credits: SalaryCredit[] = [];
  for (const c of rows) {
    if (c.amountMinor > 0) segments.push({ key: `${part[0]}-${c.categoryId}`, label: c.name, color: c.color, amountMinor: c.amountMinor, part });
    else if (c.amountMinor < 0) credits.push({ key: `${part[0]}-${c.categoryId}`, label: c.name, color: c.color, amountMinor: -c.amountMinor, part });
  }
  return { segments, credits };
}

/**
 * Turns the API answer into bars and lists. The bar shows what was spent per category (positive nets only) and what
 * is left; refunds that made a category negative are listed as credits and widen the money available instead.
 */
export function buildSalaryView(r: SalaryResponse): SalaryView {
  const sp = split(r.spendingByCategory, "spending");
  const inv = split(r.investmentByCategory, "investment");
  const segments = [...sp.segments, ...inv.segments];
  const credits = [...sp.credits, ...inv.credits];
  const creditsMinor = credits.reduce((a, c) => a + c.amountMinor, 0);
  const spentMinor = segments.reduce((a, s) => a + s.amountMinor, 0);

  const incomeRows: IncomeRow[] = [];
  if (r.salaryMinor !== null) incomeRows.push({ key: "salary", label: "Maaş", amountMinor: r.salaryMinor });
  for (const c of r.incomeByCategory) incomeRows.push({ key: `inc-${c.categoryId}`, label: c.name === "Gelir" ? "Ek gelir" : `Ek gelir: ${c.name}`, amountMinor: c.amountMinor });

  const carriedFrom = r.salaryMinor !== null && r.salarySourceMonth && r.salarySourceMonth !== r.month ? r.salarySourceMonth : null;
  const base = {
    credits,
    creditsMinor,
    incomeRows,
    totalIncomeMinor: (r.salaryMinor ?? 0) + r.extraIncomeMinor,
    remainderMinor: r.remainderMinor,
    overspentMinor: r.overspentMinor,
    carriedFrom,
  };
  if (r.remainderMinor === null) {
    return { ...base, state: "no-income", segments, scaleMinor: spentMinor, incomeMark: null };
  }
  if (r.remainderMinor < 0) {
    const available = Math.max(0, base.totalIncomeMinor) + creditsMinor;
    return { ...base, state: "over", segments, scaleMinor: spentMinor, incomeMark: spentMinor > 0 ? Math.min(1, available / spentMinor) : null };
  }
  if (r.remainderMinor > 0) segments.push({ key: "remainder", label: "Kalan", color: null, amountMinor: r.remainderMinor, part: "remainder" });
  return { ...base, state: "ok", segments, scaleMinor: spentMinor + r.remainderMinor, incomeMark: null };
}

/** Headline money figures of a month for the summary tab; null when the remainder is unknown. */
export function monthIncomeFigures(r: Pick<SalaryResponse, "salaryMinor" | "extraIncomeMinor" | "remainderMinor" | "overspentMinor">) {
  if (r.remainderMinor === null) return null;
  return { incomeMinor: (r.salaryMinor ?? 0) + r.extraIncomeMinor, remainderMinor: r.remainderMinor, overspentMinor: r.overspentMinor };
}
