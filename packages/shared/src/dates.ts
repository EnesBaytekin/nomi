/**
 * Date helpers. A "local date" is a plain `YYYY-MM-DD` string, a "month" is `YYYY-MM`.
 * Calendar arithmetic is done on UTC day numbers, so it is independent of the host timezone.
 * Weeks start on Monday.
 */

export type LocalDate = string;
export type MonthString = string;
export type Bucket = "day" | "week" | "month";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

export function isValidLocalDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return y >= 1900 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

export function isValidMonth(s: string): boolean {
  const m = MONTH_RE.exec(s);
  if (!m) return false;
  const mo = Number(m[2]);
  return Number(m[1]) >= 1900 && mo >= 1 && mo <= 12;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function pad(n: number, w = 2): string {
  return String(n).padStart(w, "0");
}

export function formatLocalDate(year: number, month1: number, day: number): LocalDate {
  return `${pad(year, 4)}-${pad(month1)}-${pad(day)}`;
}

export function parseLocalDate(s: LocalDate): { year: number; month: number; day: number } {
  const m = DATE_RE.exec(s);
  if (!m || !isValidLocalDate(s)) throw new RangeError(`Invalid local date "${s}"`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

export function parseMonth(s: MonthString): { year: number; month: number } {
  const m = MONTH_RE.exec(s);
  if (!m || !isValidMonth(s)) throw new RangeError(`Invalid month "${s}"`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

/** Days since 1970-01-01 for a local date. */
export function toDayNumber(date: LocalDate): number {
  const { year, month, day } = parseLocalDate(date);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

export function fromDayNumber(n: number): LocalDate {
  const d = new Date(n * DAY_MS);
  return formatLocalDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date: LocalDate, n: number): LocalDate {
  return fromDayNumber(toDayNumber(date) + n);
}

/** Number of days from `a` to `b` (b - a). */
export function diffDays(a: LocalDate, b: LocalDate): number {
  return toDayNumber(b) - toDayNumber(a);
}

/** ISO weekday: Monday = 1 ... Sunday = 7. */
export function isoWeekday(date: LocalDate): number {
  const dn = toDayNumber(date);
  return ((((dn + 3) % 7) + 7) % 7) + 1; // 1970-01-01 was a Thursday (4)
}

export function weekStart(date: LocalDate): LocalDate {
  return addDays(date, 1 - isoWeekday(date));
}

export function monthOf(date: LocalDate): MonthString {
  return date.slice(0, 7);
}

export function monthStart(date: LocalDate | MonthString): LocalDate {
  return `${date.slice(0, 7)}-01`;
}

export function monthEnd(month: MonthString): LocalDate {
  const { year, month: m } = parseMonth(month.slice(0, 7));
  return formatLocalDate(year, m, daysInMonth(year, m));
}

export function shiftMonth(month: MonthString, delta: number): MonthString {
  const { year, month: m } = parseMonth(month);
  const idx = year * 12 + (m - 1) + delta;
  return `${pad(Math.floor(idx / 12), 4)}-${pad((idx % 12) + 1)}`;
}

/** Day-of-month `day` inside `month`, clamped to the month length (31 -> 28/29/30). */
export function clampDayInMonth(month: MonthString, day: number): LocalDate {
  const { year, month: m } = parseMonth(month);
  return formatLocalDate(year, m, Math.min(Math.max(day, 1), daysInMonth(year, m)));
}

/** Same day-of-month `monthsBack` months earlier, clamped (Mar 31 - 1 month = Feb 28/29). */
export function sameDayInPreviousMonth(date: LocalDate, monthsBack = 1): LocalDate {
  const { day } = parseLocalDate(date);
  return clampDayInMonth(shiftMonth(monthOf(date), -monthsBack), day);
}

export function bucketStart(date: LocalDate, bucket: Bucket): LocalDate {
  if (bucket === "day") return date;
  return bucket === "week" ? weekStart(date) : monthStart(date);
}

export function nextBucketStart(start: LocalDate, bucket: Bucket): LocalDate {
  if (bucket === "day") return addDays(start, 1);
  if (bucket === "week") return addDays(start, 7);
  return monthStart(`${shiftMonth(monthOf(start), 1)}-01`);
}

/** Start dates of every bucket that overlaps [from, to] (inclusive), including empty ones. */
export function bucketStarts(from: LocalDate, to: LocalDate, bucket: Bucket): LocalDate[] {
  const out: LocalDate[] = [];
  if (from > to) return out;
  for (let cur = bucketStart(from, bucket); cur <= to; cur = nextBucketStart(cur, bucket)) out.push(cur);
  return out;
}

/** Inclusive last day of the bucket starting at `start`. */
export function bucketEnd(start: LocalDate, bucket: Bucket): LocalDate {
  return addDays(nextBucketStart(start, bucket), -1);
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

function zonedParts(utcMs: number, timeZone: string) {
  const out: Record<string, number> = {};
  for (const p of partsFormatter(timeZone).formatToParts(new Date(utcMs))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return out as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** Local calendar date (YYYY-MM-DD) of a UTC instant in an IANA timezone. */
export function localDateForInstant(utcMs: number, timeZone: string): LocalDate {
  const p = zonedParts(utcMs, timeZone);
  return formatLocalDate(p.year, p.month, p.day);
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
export function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const p = zonedParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** UTC instant (ms) of 00:00 local time on `date` in `timeZone` (first instant of that local day). */
export function startOfLocalDayUtcMs(date: LocalDate, timeZone: string): number {
  const { year, month, day } = parseLocalDate(date);
  const naive = Date.UTC(year, month - 1, day);
  // Candidate offsets around the day: pick the earliest instant whose local date is `date`.
  const offsets = new Set([zoneOffsetMs(naive - DAY_MS, timeZone), zoneOffsetMs(naive + DAY_MS, timeZone)]);
  const candidates = [...offsets].map((o) => naive - o).sort((a, b) => a - b);
  for (const c of candidates) {
    if (localDateForInstant(c, timeZone) === date && localDateForInstant(c - 1, timeZone) !== date) return c;
  }
  // Midnight skipped by a DST jump: first instant of the day is the transition itself.
  let lo = naive - 2 * DAY_MS;
  let hi = naive + 2 * DAY_MS;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (localDateForInstant(mid, timeZone) < date) lo = mid;
    else hi = mid;
  }
  return hi;
}
