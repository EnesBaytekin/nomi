import { describe, expect, it } from "vitest";
import { amountMinorOf, applyKey, formatAmountText, keyboardToKeypad, type KeypadKey } from "../src/lib/amountInput";

const type = (keys: KeypadKey[]) => keys.reduce((t, k) => applyKey(t, k), "");

describe("amount keypad", () => {
  it("builds digits and a decimal part", () => {
    expect(type(["1", "2", ",", "5"])).toBe("12,5");
  });
  it("starts with 0, when comma comes first", () => {
    expect(type([","])).toBe("0,");
  });
  it("allows only one comma and two decimals", () => {
    expect(type(["1", ",", ",", "2", "3", "4"])).toBe("1,23");
  });
  it("does not stack leading zeros", () => {
    expect(type(["0", "0", "5"])).toBe("5");
    expect(type(["0", "0"])).toBe("0");
  });
  it("limits integer digits", () => {
    expect(type(Array(12).fill("9") as KeypadKey[])).toBe("999999999");
  });
  it("backspace removes the last character, also a comma", () => {
    expect(type(["1", ",", "backspace"])).toBe("1");
    expect(applyKey("", "backspace")).toBe("");
  });
  it("formats with Turkish grouping", () => {
    expect(formatAmountText("1250,5")).toBe("1.250,5");
    expect(formatAmountText("1234567")).toBe("1.234.567");
    expect(formatAmountText("")).toBe("0");
    expect(formatAmountText("0,")).toBe("0,");
  });
  it("converts through parseMoneyInput", () => {
    expect(amountMinorOf("1250,5")).toBe(125050);
    expect(amountMinorOf("45,")).toBe(4500);
    expect(amountMinorOf("0")).toBeNull();
    expect(amountMinorOf("")).toBeNull();
    expect(amountMinorOf("0,")).toBeNull();
  });
  it("maps keyboard keys", () => {
    expect(keyboardToKeypad("7")).toBe("7");
    expect(keyboardToKeypad(",")).toBe(",");
    expect(keyboardToKeypad(".")).toBe(",");
    expect(keyboardToKeypad("Backspace")).toBe("backspace");
    expect(keyboardToKeypad("a")).toBeNull();
  });
});
