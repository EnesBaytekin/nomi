import type { SalaryResponse } from "@nomi/shared";

export interface SalarySegment {
  key: string;
  label: string;
  /** Category colour from the data; null for the neutral remainder. */
  color: string | null;
  amountMinor: number;
  part: "spending" | "investment" | "remainder";
}

export type SalaryState = "no-salary" | "ok" | "over";

export interface SalaryView {
  state: SalaryState;
  segments: SalarySegment[];
  /** What the full bar width stands for: salary, or spending+investment when that is more (or no salary). */
  scaleMinor: number;
  /** Position of the salary on the bar (0..1) when overspent, else null. */
  salaryMark: number | null;
  carriedFrom: string | null;
}

/** Turns the API answer into bar segments. Spending categories, then investment, then the remainder. */
export function buildSalaryView(r: SalaryResponse): SalaryView {
  const segments: SalarySegment[] = [
    ...r.spendingByCategory.map((c) => ({
      key: `s-${c.categoryId}`,
      label: c.name,
      color: c.color,
      amountMinor: c.amountMinor,
      part: "spending" as const,
    })),
    ...r.investmentByCategory.map((c) => ({
      key: `i-${c.categoryId}`,
      label: c.name,
      color: c.color,
      amountMinor: c.amountMinor,
      part: "investment" as const,
    })),
  ];
  const used = r.spendingMinor + r.investmentMinor;
  const carriedFrom = r.salaryMinor !== null && r.salarySourceMonth && r.salarySourceMonth !== r.month ? r.salarySourceMonth : null;
  if (r.salaryMinor === null) {
    return { state: "no-salary", segments, scaleMinor: used, salaryMark: null, carriedFrom: null };
  }
  if (used > r.salaryMinor) {
    return { state: "over", segments, scaleMinor: used, salaryMark: used > 0 ? r.salaryMinor / used : null, carriedFrom };
  }
  const remainder = r.salaryMinor - used;
  if (remainder > 0) {
    segments.push({ key: "remainder", label: "Kalan", color: null, amountMinor: remainder, part: "remainder" });
  }
  return { state: "ok", segments, scaleMinor: r.salaryMinor, salaryMark: null, carriedFrom };
}
