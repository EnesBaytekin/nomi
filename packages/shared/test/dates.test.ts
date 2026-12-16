import { describe, expect, it } from "vitest";
import {
  bucketStart,
  bucketStarts,
  clampDayInMonth,
  daysInMonth,
  isoWeekday,
  isValidLocalDate,
  localDateForInstant,
  monthEnd,
  sameDayInPreviousMonth,
  shiftMonth,
  startOfLocalDayUtcMs,
  weekStart,
} from "../src/index.js";

const IST = "Europe/Istanbul";
const utc = (s: string) => Date.parse(s);

describe("local date for instant (Europe/Istanbul, UTC+3)", () => {
  it("flips at local midnight", () => {
    expect(localDateForInstant(utc("2025-12-31T20:59:59.999Z"), IST)).toBe("2025-12-31");
    expect(localDateForInstant(utc("2025-12-31T21:00:00.000Z"), IST)).toBe("2026-01-01");
    expect(localDateForInstant(utc("2026-02-28T21:00:00Z"), IST)).toBe("2026-03-01");
    expect(localDateForInstant(utc("2024-02-28T21:00:00Z"), IST)).toBe("2024-02-29");
  });
  it("differs from UTC date late in the evening", () => {
    expect(localDateForInstant(utc("2026-03-10T22:30:00Z"), IST)).toBe("2026-03-11");
    expect(localDateForInstant(utc("2026-03-10T22:30:00Z"), "UTC")).toBe("2026-03-10");
    expect(localDateForInstant(utc("2026-03-10T22:30:00Z"), "America/Los_Angeles")).toBe("2026-03-10");
  });
});

describe("week and month buckets (Monday start)", () => {
  it("week edges around midnight in Istanbul", () => {
    // Sunday 2026-01-04 23:59:59 local is still the week of Monday 2025-12-29.
    const sunEnd = localDateForInstant(utc("2026-01-04T20:59:59Z"), IST);
    expect(sunEnd).toBe("2026-01-04");
    expect(bucketStart(sunEnd, "week")).toBe("2025-12-29");
    // One second later it is Monday 2026-01-05, a new week.
    const monStart = localDateForInstant(utc("2026-01-04T21:00:00Z"), IST);
    expect(monStart).toBe("2026-01-05");
    expect(bucketStart(monStart, "week")).toBe("2026-01-05");
  });
  it("month edges around midnight in Istanbul", () => {
    expect(bucketStart(localDateForInstant(utc("2026-01-31T20:59:59Z"), IST), "month")).toBe("2026-01-01");
    expect(bucketStart(localDateForInstant(utc("2026-01-31T21:00:00Z"), IST), "month")).toBe("2026-02-01");
  });
  it("weekday math", () => {
    expect(isoWeekday("2026-01-05")).toBe(1);
    expect(isoWeekday("2026-01-04")).toBe(7);
    expect(isoWeekday("1970-01-01")).toBe(4);
    expect(weekStart("2026-03-01")).toBe("2026-02-23");
  });
  it("bucketStarts fills empty buckets across year/leap boundaries", () => {
    expect(bucketStarts("2025-12-30", "2026-01-06", "week")).toEqual(["2025-12-29", "2026-01-05"]);
    expect(bucketStarts("2025-11-15", "2026-02-02", "month")).toEqual(["2025-11-01", "2025-12-01", "2026-01-01", "2026-02-01"]);
    expect(bucketStarts("2024-02-27", "2024-03-01", "day")).toEqual(["2024-02-27", "2024-02-28", "2024-02-29", "2024-03-01"]);
    expect(bucketStarts("2026-02-02", "2026-02-01", "day")).toEqual([]);
  });
});

describe("day clamping", () => {
  it("clamps across months", () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(clampDayInMonth("2026-02", 31)).toBe("2026-02-28");
    expect(clampDayInMonth("2024-02", 31)).toBe("2024-02-29");
    expect(clampDayInMonth("2026-04", 31)).toBe("2026-04-30");
    expect(sameDayInPreviousMonth("2026-03-31")).toBe("2026-02-28");
    expect(sameDayInPreviousMonth("2026-01-31")).toBe("2025-12-31");
    expect(sameDayInPreviousMonth("2026-05-31", 3)).toBe("2026-02-28");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2025-12", 14)).toBe("2027-02");
    expect(monthEnd("2024-02")).toBe("2024-02-29");
  });
  it("validates dates", () => {
    expect(isValidLocalDate("2026-02-29")).toBe(false);
    expect(isValidLocalDate("2024-02-29")).toBe(true);
    expect(isValidLocalDate("2026-13-01")).toBe(false);
    expect(isValidLocalDate("2026-1-01")).toBe(false);
  });
});

describe("startOfLocalDayUtcMs", () => {
  it("Istanbul", () => {
    expect(startOfLocalDayUtcMs("2026-01-01", IST)).toBe(utc("2025-12-31T21:00:00Z"));
  });
  it("DST zone", () => {
    expect(startOfLocalDayUtcMs("2026-03-08", "America/New_York")).toBe(utc("2026-03-08T05:00:00Z"));
    expect(startOfLocalDayUtcMs("2026-03-09", "America/New_York")).toBe(utc("2026-03-09T04:00:00Z"));
  });
  it("midnight skipped by DST (Sao Paulo 2018-11-04)", () => {
    const ms = startOfLocalDayUtcMs("2018-11-04", "America/Sao_Paulo");
    expect(localDateForInstant(ms, "America/Sao_Paulo")).toBe("2018-11-04");
    expect(localDateForInstant(ms - 1, "America/Sao_Paulo")).toBe("2018-11-03");
  });
});
