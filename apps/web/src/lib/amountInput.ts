import { parseMoneyInput } from "@nomi/shared";

export type KeypadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "," | "backspace";

const MAX_INT_DIGITS = 9;

/** Pure reducer for the in-app keypad. The text is always a valid prefix of a Turkish amount ("12,5"). */
export function applyKey(text: string, key: KeypadKey): string {
  if (key === "backspace") return text.slice(0, -1);
  if (key === ",") {
    if (text.includes(",")) return text;
    return text === "" ? "0," : `${text},`;
  }
  const comma = text.indexOf(",");
  if (comma !== -1) {
    return text.length - comma - 1 >= 2 ? text : text + key;
  }
  if (text === "0") return key === "0" ? text : key;
  if (text.length >= MAX_INT_DIGITS) return text;
  return text + key;
}

/** Maps a KeyboardEvent.key to a keypad key, or null. Dot and comma both give the decimal mark. */
export function keyboardToKeypad(key: string): KeypadKey | null {
  if (/^[0-9]$/.test(key)) return key as KeypadKey;
  if (key === "," || key === ".") return ",";
  if (key === "Backspace") return "backspace";
  return null;
}

/** "1250,5" -> "1.250,5" for the big amount display. */
export function formatAmountText(text: string): string {
  if (text === "") return "0";
  const comma = text.indexOf(",");
  const int = comma === -1 ? text : text.slice(0, comma);
  const rest = comma === -1 ? "" : text.slice(comma);
  let out = "";
  for (let i = 0; i < int.length; i++) {
    if (i > 0 && (int.length - i) % 3 === 0) out += ".";
    out += int[i];
  }
  return out + rest;
}

/** Minor units for the current text, or null when empty/zero/invalid. */
export function amountMinorOf(text: string): number | null {
  const r = parseMoneyInput(text);
  return r.ok ? r.minor : null;
}
