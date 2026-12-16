import { describe, expect, it } from "vitest";
import { formatKurus, formatMinorForInput, formatMinorPlain, MAX_AMOUNT_MINOR, parseMoneyInput } from "../src/index.js";

const ok = (s: string, minor: number) => expect(parseMoneyInput(s)).toEqual({ ok: true, minor });
const bad = (s: string, error?: string) => {
  const r = parseMoneyInput(s);
  expect(r.ok).toBe(false);
  if (error && !r.ok) expect(r.error).toBe(error);
};

describe("parseMoneyInput", () => {
  it("parses Turkish formats", () => {
    ok("1.250,50", 125050);
    ok("1250,5", 125050);
    ok("45", 4500);
    ok("45,", 4500);
    ok(",5", 50);
    ok("0,05", 5);
    ok("1.250", 125000);
    ok("1.250.000,99", 125000099);
    ok(" 12,34 ", 1234);
    ok("₺1.250,50", 125050);
    ok("45 TL", 4500);
  });

  it("is exact where floats are not (0,29 / 1,15 / 19,99)", () => {
    ok("0,29", 29);
    ok("1,15", 115);
    ok("19,99", 1999);
    ok("999999999,99", MAX_AMOUNT_MINOR);
  });

  it("rejects invalid input", () => {
    bad("", "empty");
    bad("   ", "empty");
    bad(",", "empty");
    bad("abc", "invalid");
    bad("1,2,3", "invalid");
    bad("1.5", "invalid");
    bad("12.34", "invalid");
    bad("1..250", "invalid");
    bad("1,250.50", "invalid");
    bad("01", "invalid");
    bad("1e3", "invalid");
    bad("1,234", "too_many_decimals");
    bad("-5", "negative");
    bad("0", "zero");
    bad("0,00", "zero");
    bad("1000000000,00", "too_large");
    bad("99999999999999999999", "too_large");
  });

  it("allows zero when asked", () => {
    expect(parseMoneyInput("0", { allowZero: true })).toEqual({ ok: true, minor: 0 });
  });
});

describe("formatting", () => {
  const intl = new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY" });
  it("matches Intl tr-TR", () => {
    for (const minor of [0, 5, 50, 100, 4500, 125050, 99999, 100000, 123456789, MAX_AMOUNT_MINOR, -125050, -5]) {
      expect(formatKurus(minor).replace(/\s/g, " ")).toBe(intl.format(minor / 100).replace(/\s/g, " "));
    }
  });
  it("plain and input forms", () => {
    expect(formatMinorPlain(125050)).toBe("1.250,50");
    expect(formatMinorForInput(125050)).toBe("1250,5");
    expect(formatMinorForInput(4500)).toBe("45");
    expect(formatMinorForInput(5)).toBe("0,05");
  });
  it("round-trips through parse", () => {
    for (const minor of [1, 99, 100, 101, 12345, 125050, 100000000]) {
      expect(parseMoneyInput(formatMinorPlain(minor))).toEqual({ ok: true, minor });
      expect(parseMoneyInput(formatMinorForInput(minor))).toEqual({ ok: true, minor });
    }
  });
});
