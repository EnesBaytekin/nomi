import { localDateForInstant, parseLocalDate, zoneOffsetMs } from "@nomi/shared";

/** How far into the future an entry time may be (clock drift between devices). */
export const FUTURE_TOLERANCE_MS = 5 * 60_000;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** "HH:MM" wall-clock time of an instant in the given timezone. */
export function localTimeForInstant(utcMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(
    new Date(utcMs),
  );
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

/**
 * The UTC instant of a wall-clock date ("YYYY-MM-DD") and time ("HH:MM") in `timeZone`,
 * independent of the device's own timezone. Null for invalid input or a time that does not exist (DST gap).
 */
export function zonedInstant(date: string, time: string, timeZone: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  let year: number, month: number, day: number;
  try {
    ({ year, month, day } = parseLocalDate(date));
  } catch {
    return null;
  }
  const naive = Date.UTC(year, month - 1, day, hh, mm);
  if (Number.isNaN(naive)) return null;
  let t = naive - zoneOffsetMs(naive, timeZone);
  t = naive - zoneOffsetMs(t, timeZone);
  // Round trip: reject normalised dates (31 Feb) and wall-clock times skipped by a DST jump.
  if (localDateForInstant(t, timeZone) !== date || localTimeForInstant(t, timeZone) !== `${pad(hh)}:${pad(mm)}`) return null;
  return t;
}

/** Short label for a chosen moment: "Dün 21:30", "12 Ara 21:30", or "Bugün 08:15". */
export function describeMoment(utcMs: number, nowMs: number, timeZone: string): string {
  const date = localDateForInstant(utcMs, timeZone);
  const today = localDateForInstant(nowMs, timeZone);
  const time = localTimeForInstant(utcMs, timeZone);
  if (date === today) return `Bugün ${time}`;
  if (date === localDateForInstant(nowMs - 86_400_000, timeZone)) return `Dün ${time}`;
  const { year, month, day } = parseLocalDate(date);
  const label = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day)),
  );
  const thisYear = parseLocalDate(today).year;
  return `${label}${year === thisYear ? "" : ` ${year}`} ${time}`;
}
