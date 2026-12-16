import { describe, expect, it } from "vitest";
import {
  CreateExpenseRequestSchema,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  ErrorResponseSchema,
  ListExpensesQuerySchema,
  PutIncomeRequestSchema,
  SeriesQuerySchema,
  UpdateExpenseRequestSchema,
} from "../src/index.js";

const id = "3f2b8f0e-5c1a-4d6b-9a77-0c1d2e3f4a5b";

describe("contracts", () => {
  it("error codes are fully mapped", () => {
    for (const c of ERROR_CODES) {
      expect(ERROR_HTTP_STATUS[c]).toBeGreaterThanOrEqual(400);
      expect(ERROR_MESSAGES[c].length).toBeGreaterThan(0);
    }
    expect(ErrorResponseSchema.safeParse({ error: { code: "NOT_FOUND", message: "x" } }).success).toBe(true);
    expect(ErrorResponseSchema.safeParse({ error: { code: "NOPE", message: "x" } }).success).toBe(false);
  });
  it("expense create", () => {
    const base = { id, typeId: id, amountMinor: 4500, occurredAt: 1_700_000_000_000 };
    expect(CreateExpenseRequestSchema.safeParse(base).success).toBe(true);
    expect(CreateExpenseRequestSchema.safeParse({ ...base, amountMinor: 0 }).success).toBe(false);
    expect(CreateExpenseRequestSchema.safeParse({ ...base, amountMinor: 45.5 }).success).toBe(false);
    expect(UpdateExpenseRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdateExpenseRequestSchema.safeParse({ note: null }).success).toBe(true);
  });
  it("query parsing", () => {
    const q = ListExpensesQuerySchema.parse({ typeIds: `${id},${id}`, from: "2026-01-01" });
    expect(q.typeIds).toHaveLength(2);
    expect(q.limit).toBe(50);
    expect(ListExpensesQuerySchema.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success).toBe(false);
    const s = SeriesQuerySchema.parse({ from: "2026-01-01", to: "2026-01-31" });
    expect(s).toMatchObject({ bucket: "day", groupBy: "none", scope: "spending" });
    expect(SeriesQuerySchema.safeParse({ from: "2026-01-01", to: "2026-01-31", ids: Array(6).fill(id).join(",") }).success).toBe(false);
  });
  it("income", () => {
    expect(PutIncomeRequestSchema.safeParse({ amountMinor: 0 }).success).toBe(true);
    expect(PutIncomeRequestSchema.safeParse({ amountMinor: -1 }).success).toBe(false);
  });
});
