import { parseLocalDate, type Bucket } from "@nomi/shared";
import { MONTH_NAMES, MONTH_SHORT } from "../format";

export function unitName(unit: Bucket): string {
  return unit === "day" ? "Günlük" : unit === "week" ? "Haftalık" : "Aylık";
}

/** "1–16 Aralık 2026", "16 Kas – 16 Ara 2026", "16 Ara 2025 – 16 Ara 2026". */
export function rangeText(from: string, to: string): string {
  const a = parseLocalDate(from);
  const b = parseLocalDate(to);
  if (a.year === b.year && a.month === b.month) {
    return a.day === b.day ? `${a.day} ${MONTH_NAMES[a.month - 1]} ${a.year}` : `${a.day}–${b.day} ${MONTH_NAMES[a.month - 1]} ${a.year}`;
  }
  if (a.year === b.year) return `${a.day} ${MONTH_SHORT[a.month - 1]} – ${b.day} ${MONTH_SHORT[b.month - 1]} ${a.year}`;
  return `${a.day} ${MONTH_SHORT[a.month - 1]} ${a.year} – ${b.day} ${MONTH_SHORT[b.month - 1]} ${b.year}`;
}

/** "Günlük · 1–16 Aralık 2026" */
export function captionText(unit: Bucket, from: string, to: string): string {
  return `${unitName(unit)} · ${rangeText(from, to)}`;
}
