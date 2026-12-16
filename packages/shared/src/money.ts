/**
 * Money helpers. All amounts are integer kuruş (1 TRY = 100 kuruş).
 * No floating point arithmetic is used for parsing or formatting.
 */

/** Largest accepted amount in kuruş (999.999.999,99 TRY); well below 2^53. */
export const MAX_AMOUNT_MINOR = 99_999_999_999;

export type MoneyParseError = "empty" | "invalid" | "negative" | "too_many_decimals" | "zero" | "too_large";

export type MoneyParseResult = { ok: true; minor: number } | { ok: false; error: MoneyParseError };

export interface ParseMoneyOptions {
  /** Accept 0 (default false: amounts must be positive). */
  allowZero?: boolean;
}

// "1250" | "1.250" | "1.250.000" with optional ",d" / ",dd" / trailing ","
const GROUPED = /^(?:0|[1-9]\d{0,2}(?:\.\d{3})+|[1-9]\d*)?(?:,(\d{0,3}))?$/;

/**
 * Parses Turkish-formatted user input ("1.250,50", "1250,5", "45", ",5", "45,")
 * into integer kuruş. "." is only a thousands separator, "," is the decimal mark.
 */
export function parseMoneyInput(input: string, options: ParseMoneyOptions = {}): MoneyParseResult {
  const s = input.trim().replace(/\s+/g, "").replace(/^₺|₺$/g, "").replace(/(?:TL|TRY)$/i, "");
  if (s === "" || s === ",") return { ok: false, error: "empty" };
  if (s.startsWith("-") || s.startsWith("−")) return { ok: false, error: "negative" };
  if (!GROUPED.test(s)) return { ok: false, error: "invalid" };

  const commaAt = s.indexOf(",");
  let intPart = commaAt === -1 ? s : s.slice(0, commaAt);
  const frac = commaAt === -1 ? "" : s.slice(commaAt + 1);
  if (frac.length > 2) return { ok: false, error: "too_many_decimals" };
  intPart = intPart.replaceAll(".", "");
  if (intPart === "") intPart = "0";

  if (intPart.length > 11) return { ok: false, error: "too_large" };
  const kurus = Number(frac.padEnd(2, "0"));
  const minor = Number(intPart) * 100 + kurus; // integer * integer, exact below 2^53
  if (minor > MAX_AMOUNT_MINOR) return { ok: false, error: "too_large" };
  if (minor === 0 && !options.allowZero) return { ok: false, error: "zero" };
  return { ok: true, minor };
}

/** Turkish user-visible message for a parse error. */
export const MONEY_ERROR_MESSAGES: Record<MoneyParseError, string> = {
  empty: "Tutar giriniz.",
  invalid: "Geçersiz tutar.",
  negative: "Tutar negatif olamaz.",
  too_many_decimals: "En fazla iki kuruş hanesi girilebilir.",
  zero: "Tutar sıfırdan büyük olmalı.",
  too_large: "Tutar çok büyük.",
};

/** Throws on invalid input; convenient for tests and trusted callers. */
export function parseMoneyOrThrow(input: string, options?: ParseMoneyOptions): number {
  const r = parseMoneyInput(input, options);
  if (!r.ok) throw new RangeError(`Invalid money input "${input}": ${r.error}`);
  return r.minor;
}

export function isValidMinor(value: unknown, options: ParseMoneyOptions = {}): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value <= MAX_AMOUNT_MINOR &&
    (options.allowZero ? value >= 0 : value > 0)
  );
}

function groupThousands(digits: string): string {
  let out = "";
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ".";
    out += digits[i];
  }
  return out;
}

/** "1.250,50" (no currency symbol), integer arithmetic only. Negative values get "-". */
export function formatMinorPlain(minor: number): string {
  if (!Number.isSafeInteger(minor)) throw new RangeError("minor must be a safe integer");
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const kurus = abs % 100;
  return `${minor < 0 ? "-" : ""}${groupThousands(String(whole))},${String(kurus).padStart(2, "0")}`;
}

/** Same output as Intl.NumberFormat('tr-TR', {style:'currency', currency:'TRY'}): "₺1.250,50". */
export function formatKurus(minor: number): string {
  const plain = formatMinorPlain(minor);
  return plain.startsWith("-") ? `-₺${plain.slice(1)}` : `₺${plain}`;
}

/** Editable text for an input field: 125050 -> "1250,50", 4500 -> "45", 4550 -> "45,5". */
export function formatMinorForInput(minor: number): string {
  if (!Number.isSafeInteger(minor) || minor < 0) throw new RangeError("minor must be a non-negative safe integer");
  const whole = Math.floor(minor / 100);
  const kurus = minor % 100;
  if (kurus === 0) return String(whole);
  return `${whole},${String(kurus).padStart(2, "0").replace(/0$/, "")}`;
}
