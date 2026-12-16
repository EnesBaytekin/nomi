import { describe, expect, it } from "vitest";
import { describeUserAgent, formatLastActive } from "../src/lib/device";
import { describeMoment, localTimeForInstant, zonedInstant } from "../src/lib/localTime";
import { findNameClash } from "../src/lib/names";

describe("findNameClash", () => {
  const items = [
    { id: "1", name: "Yemek" },
    { id: "2", name: "Işık", archived: true },
    { id: "3", name: "İçecek" },
  ];
  it("flags an exact duplicate", () => expect(findNameClash(" Yemek ", items)?.kind).toBe("exact"));
  it("flags a case-only difference", () => expect(findNameClash("yemek", items)).toMatchObject({ kind: "similar", other: { id: "1" } }));
  it("uses Turkish case rules (I/ı, İ/i)", () => {
    expect(findNameClash("ışık", items)).toMatchObject({ kind: "similar", other: { id: "2", archived: true } });
    expect(findNameClash("içecek", items)?.kind).toBe("similar");
    expect(findNameClash("ICECEK", items)).toBeNull(); // not the same word in Turkish
    expect(findNameClash("isik", items)).toBeNull();
  });
  it("ignores itself and empty names", () => {
    expect(findNameClash("Yemek", items, "1")).toBeNull();
    expect(findNameClash("  ", items)).toBeNull();
  });
});

describe("describeUserAgent", () => {
  it("names Android Chrome", () =>
    expect(describeUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36")).toBe("Chrome · Android 14"));
  it("names Firefox on Linux", () => expect(describeUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0")).toBe("Firefox · Linux"));
  it("names Edge before Chrome", () => expect(describeUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126 Safari/537.36 Edg/126")).toBe("Edge · Windows"));
  it("handles a missing agent", () => expect(describeUserAgent(null)).toBe("Bilinmeyen cihaz"));
});

describe("formatLastActive", () => {
  const now = Date.UTC(2026, 11, 16, 12);
  it("is relative", () => {
    expect(formatLastActive(now - 10_000, now, "UTC")).toBe("az önce");
    expect(formatLastActive(now - 5 * 60_000, now, "UTC")).toBe("5 dk önce");
    expect(formatLastActive(now - 3 * 3_600_000, now, "UTC")).toBe("3 sa önce");
    expect(formatLastActive(now - 30 * 3_600_000, now, "UTC")).toBe("dün");
  });
});

describe("zonedInstant", () => {
  it("reads the wall clock in the given timezone, not the device's", () => {
    expect(zonedInstant("2026-12-15", "21:30", "Europe/Istanbul")).toBe(Date.UTC(2026, 11, 15, 18, 30));
    expect(zonedInstant("2026-12-15", "21:30", "America/New_York")).toBe(Date.UTC(2026, 11, 16, 2, 30));
  });
  it("round trips with localTimeForInstant", () => {
    const t = zonedInstant("2026-07-01", "00:05", "Europe/Istanbul")!;
    expect(localTimeForInstant(t, "Europe/Istanbul")).toBe("00:05");
  });
  it("rejects invalid input and DST gaps", () => {
    expect(zonedInstant("2026-02-31", "10:00", "Europe/Istanbul")).toBeNull();
    expect(zonedInstant("2026-12-15", "25:00", "Europe/Istanbul")).toBeNull();
    expect(zonedInstant("2026-03-08", "02:30", "America/New_York")).toBeNull();
  });
});

describe("describeMoment", () => {
  const now = Date.UTC(2026, 11, 16, 10); // 13:00 in Istanbul
  it("labels today, yesterday and older dates", () => {
    expect(describeMoment(Date.UTC(2026, 11, 16, 5, 15), now, "Europe/Istanbul")).toBe("Bugün 08:15");
    expect(describeMoment(Date.UTC(2026, 11, 15, 18, 30), now, "Europe/Istanbul")).toBe("Dün 21:30");
    expect(describeMoment(Date.UTC(2026, 11, 3, 9, 0), now, "Europe/Istanbul")).toMatch(/^3 Ara 12:00$/);
  });
});
