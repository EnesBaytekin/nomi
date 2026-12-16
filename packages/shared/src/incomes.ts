import { z } from "zod";
import { MonthSchema, NonNegativeMinorSchema } from "./common.js";

export const MonthlyIncomeSchema = z.object({ month: MonthSchema, amountMinor: NonNegativeMinorSchema });
export type MonthlyIncome = z.infer<typeof MonthlyIncomeSchema>;

/** GET /api/incomes: explicitly set months only (no carry-forward rows), ascending by month. */
export const IncomeListResponseSchema = z.object({ incomes: z.array(MonthlyIncomeSchema) });
export type IncomeListResponse = z.infer<typeof IncomeListResponseSchema>;

/** PUT /api/incomes/:month (params) with body below -> MonthlyIncome. Upsert, idempotent. */
export const IncomeMonthParamsSchema = z.object({ month: MonthSchema });
export type IncomeMonthParams = z.infer<typeof IncomeMonthParamsSchema>;
export const PutIncomeRequestSchema = z.object({ amountMinor: NonNegativeMinorSchema });
export type PutIncomeRequest = z.infer<typeof PutIncomeRequestSchema>;
export const PutIncomeResponseSchema = MonthlyIncomeSchema;
export type PutIncomeResponse = MonthlyIncome;
