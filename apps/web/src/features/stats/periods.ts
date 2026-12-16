import { addDays, bucketEnd, bucketStarts, diffDays, monthStart, shiftMonth, weekStart, type Bucket } from "@nomi/shared";

export type PresetId = "14d" | "30d" | "12w" | "6m" | "12m" | "year";

export interface Preset {
  id: PresetId;
  label: string;
  bucket: Bucket;
}

export const PRESETS: readonly Preset[] = [
  { id: "14d", label: "Son 14 gün", bucket: "day" },
  { id: "30d", label: "Son 30 gün", bucket: "day" },
  { id: "12w", label: "Son 12 hafta", bucket: "week" },
  { id: "6m", label: "Son 6 ay", bucket: "month" },
  { id: "12m", label: "Son 12 ay", bucket: "month" },
  { id: "year", label: "Bu yıl", bucket: "month" },
];

export function isPresetId(v: string | null | undefined): v is PresetId {
  return PRESETS.some((p) => p.id === v);
}

/** Inclusive local-date range of a preset ending today. Week and month presets start on a bucket boundary. */
export function rangeForPreset(id: PresetId, today: string): { from: string; to: string } {
  switch (id) {
    case "14d":
      return { from: addDays(today, -13), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "12w":
      return { from: addDays(weekStart(today), -77), to: today };
    case "6m":
      return { from: monthStart(shiftMonth(today.slice(0, 7), -5)), to: today };
    case "12m":
      return { from: monthStart(shiftMonth(today.slice(0, 7), -11)), to: today };
    case "year":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** A bucket size is only offered when it gives a readable number of points (2..~100). */
export function allowedBuckets(from: string, to: string): Bucket[] {
  const out: Bucket[] = [];
  for (const b of ["day", "week", "month"] as const) {
    const n = bucketStarts(from, to, b).length;
    if (n >= 2 && n <= 100) out.push(b);
  }
  return out.length > 0 ? out : ["day"];
}

export function pickBucket(from: string, to: string, wanted: Bucket): Bucket {
  const ok = allowedBuckets(from, to);
  if (ok.includes(wanted)) return wanted;
  return ok[0] ?? wanted;
}

export function rangeDays(from: string, to: string): number {
  return diffDays(from, to) + 1;
}

/**
 * Whether the first/last bucket only partly lies inside [from, to] (a week or month that started before `from`
 * or has not ended by `to`). Their totals are lower than a full bucket and must not read as a real drop.
 */
export function partialBuckets(buckets: readonly string[], bucket: Bucket, from: string, to: string): { first: boolean; last: boolean } {
  if (bucket === "day" || buckets.length === 0) return { first: false, last: false };
  const first = buckets[0] as string;
  const last = buckets[buckets.length - 1] as string;
  return { first: first < from, last: bucketEnd(last, bucket) > to };
}

/** Max number of x-axis labels that fit side by side, used to thin ticks. */
export function tickInterval(count: number, maxLabels: number): number {
  return Math.max(0, Math.ceil(count / maxLabels) - 1);
}
