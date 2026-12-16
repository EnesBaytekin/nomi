import {
  addDays,
  formatKurus,
  isoWeekday,
  parseLocalDate,
  parseMonth,
  startOfLocalDayUtcMs,
  zoneOffsetMs,
  type Bucket,
} from "@nomi/shared";

export const MONTH_NAMES = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
] as const;
export const MONTH_SHORT = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"] as const;
/** Index 0 = Monday (ISO weekday 1). */
export const WEEKDAY_NAMES = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"] as const;
export const WEEKDAY_SHORT = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"] as const;

/** "Aralık 2026" */
export function monthLabel(month: string): string {
  const { year, month: m } = parseMonth(month);
  return `${MONTH_NAMES[m - 1]} ${year}`;
}

/** "Aralık" */
export function monthName(month: string): string {
  return MONTH_NAMES[parseMonth(month).month - 1] ?? "";
}

/** "16 Aralık" (with the year when `withYear`). */
export function dayMonthLabel(date: string, withYear = false): string {
  const { year, month, day } = parseLocalDate(date);
  return `${day} ${MONTH_NAMES[month - 1]}${withYear ? ` ${year}` : ""}`;
}

/** "16 Aralık Çarşamba" (with year when `withYear`). */
export function dayLabel(date: string, withYear = false): string {
  return `${dayMonthLabel(date, withYear)} ${WEEKDAY_NAMES[isoWeekday(date) - 1]}`;
}

/** "16 Ara" */
export function shortDayMonth(date: string): string {
  const { month, day } = parseLocalDate(date);
  return `${day} ${MONTH_SHORT[month - 1]}`;
}

/** Compact tick for a chart axis: day -> "16", week -> "16 Ara", month -> "Ara" ("Oca 27" for January). */
export function axisDateLabel(date: string, bucket: Bucket, dayWithMonth = false): string {
  const { year, month, day } = parseLocalDate(date);
  if (bucket === "day") return dayWithMonth ? `${day} ${MONTH_SHORT[month - 1]}` : String(day);
  if (bucket === "week") return `${day} ${MONTH_SHORT[month - 1]}`;
  return month === 1 ? `Oca ${String(year).slice(2)}` : (MONTH_SHORT[month - 1] ?? "");
}

/** Full label for a bucket start in tooltips and tables. */
export function bucketLabel(start: string, bucket: Bucket, withYear = false): string {
  if (bucket === "day") return dayLabel(start, withYear);
  if (bucket === "month") return monthLabel(start.slice(0, 7));
  const end = addDays(start, 6);
  const a = parseLocalDate(start);
  const b = parseLocalDate(end);
  const left = a.month === b.month ? String(a.day) : `${a.day} ${MONTH_SHORT[a.month - 1]}`;
  return `${left}–${b.day} ${MONTH_SHORT[b.month - 1]}${withYear ? ` ${b.year}` : ""} haftası`;
}

const compactFmt = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });

/** Whole-lira compact axis label: 950, 1,2 B (bin), 3,4 Mn (milyon). Input is kuruş. */
export function compactMinor(minor: number): string {
  const lira = Math.abs(minor) / 100;
  const sign = minor < 0 ? "-" : "";
  if (lira >= 1_000_000) return `${sign}${compactFmt.format(lira / 1_000_000)} Mn`;
  if (lira >= 1_000) return `${sign}${compactFmt.format(lira / 1_000)} B`;
  return `${sign}${compactFmt.format(Math.round(lira))}`;
}

/** "+₺120,00", "-₺50,00", "₺0,00". */
export function formatSignedKurus(minor: number): string {
  if (minor > 0) return `+${formatKurus(minor)}`;
  return formatKurus(minor);
}

const percentFmt = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });

/** "%12,5", "+%12,5", "-%8". Percentages from the server are already rounded to 1 decimal. */
export function formatPercent(p: number, signed = false): string {
  const body = `%${percentFmt.format(Math.abs(p))}`;
  if (p < 0) return `-${body}`;
  return signed && p > 0 ? `+${body}` : body;
}

/** Share of a total as whole percent, "<%1" for tiny non-zero values. */
export function shareLabel(part: number, total: number): string {
  if (total <= 0 || part <= 0) return "%0";
  const pct = (part / total) * 100;
  if (pct < 1) return "<%1";
  return `%${Math.round(pct)}`;
}

const timeFmtCache = new Map<string, Intl.DateTimeFormat>();

/** "14:35" in the user's timezone. */
export function formatTime(utcMs: number, timeZone: string): string {
  let f = timeFmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("tr-TR", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    timeFmtCache.set(timeZone, f);
  }
  return f.format(new Date(utcMs));
}

/** UTC instant of local `date` + "HH:mm" in `timeZone` (handles zone offsets, including DST days). */
export function localToInstant(date: string, time: string, timeZone: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m) return startOfLocalDayUtcMs(date, timeZone);
  const { year, month, day } = parseLocalDate(date);
  const naive = Date.UTC(year, month - 1, day, Number(m[1]), Number(m[2]));
  const guess = naive - zoneOffsetMs(naive, timeZone);
  return naive - zoneOffsetMs(guess, timeZone);
}

/**
 * Evenly spaced y-axis ticks (kuruş) with round lira steps (1, 2, 2.5, 5 x 10^k) that cover `maxMinor`.
 * Returns at least [0, 100_00] so an all-zero chart still has an axis.
 */
export function niceTicks(maxMinor: number, target = 4): { ticks: number[]; max: number } {
  const maxLira = Math.max(maxMinor, 2000) / 100;
  const rough = maxLira / target;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const f = rough / pow;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
  const count = Math.ceil(maxLira / step - 1e-9);
  const ticks = Array.from({ length: count + 1 }, (_, i) => Math.round(i * step * 100));
  return { ticks, max: ticks[ticks.length - 1] ?? 0 };
}
