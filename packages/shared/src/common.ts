import { z } from "zod";
import { isValidLocalDate, isValidMonth, isValidTimeZone } from "./dates.js";
import { MAX_AMOUNT_MINOR } from "./money.js";

export const IdSchema = z.uuid();
export const LocalDateSchema = z.string().refine(isValidLocalDate, "Geçersiz tarih (YYYY-MM-DD).");
export const MonthSchema = z.string().refine(isValidMonth, "Geçersiz ay (YYYY-AA).");
export const TimeZoneSchema = z.string().refine(isValidTimeZone, "Geçersiz saat dilimi.");
/** Integer kuruş, > 0. */
export const PositiveMinorSchema = z.number().int().positive().max(MAX_AMOUNT_MINOR);
/** Integer kuruş, >= 0. */
export const NonNegativeMinorSchema = z.number().int().min(0).max(MAX_AMOUNT_MINOR);
/** Signed integer kuruş for aggregates (nets can be negative); safe-integer bounded. */
export const SignedMinorSchema = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
/** UTC milliseconds since epoch. */
export const EpochMsSchema = z.number().int().min(0).max(8_640_000_000_000_000);
export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Renk #RRGGBB biçiminde olmalı.");

/** Query helper: `a,b,c` -> ["a","b","c"]; absent/empty -> undefined. Also accepts repeated params. */
export function csvOf<T extends z.ZodType>(item: T, max = 50) {
  return z.preprocess(
    (v) => {
      if (v === undefined || v === "") return undefined;
      const parts = Array.isArray(v) ? v : [v];
      return parts.flatMap((p) => String(p).split(",")).filter((p) => p !== "");
    },
    z.array(item).max(max).optional(),
  );
}

export const IdParamsSchema = z.object({ id: IdSchema });
export type IdParams = z.infer<typeof IdParamsSchema>;
