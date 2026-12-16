import { z } from "zod";
import { csvOf, EpochMsSchema, IdSchema, LocalDateSchema, PositiveMinorSchema } from "./common.js";

export const DirectionSchema = z.enum(["expense", "income"]);
export type Direction = z.infer<typeof DirectionSchema>;

export const NOTE_MAX_LENGTH = 500;
const noteSchema = z.string().trim().max(NOTE_MAX_LENGTH);

export const ExpenseSchema = z.object({
  id: IdSchema,
  typeId: IdSchema,
  amountMinor: PositiveMinorSchema,
  /** "expense" subtracts, "income" adds (an income on a spending type is a refund). */
  direction: DirectionSchema,
  /** UTC ms. */
  occurredAt: EpochMsSchema,
  /** Derived by the server from occurredAt and the user's timezone. */
  localDate: LocalDateSchema,
  note: z.string().nullable(),
  createdAt: EpochMsSchema,
  updatedAt: EpochMsSchema,
});
export type Expense = z.infer<typeof ExpenseSchema>;

/**
 * POST /api/expenses. `id` is a client-generated UUID (idempotency key).
 * New row -> 201 Expense. Same id + identical payload -> 200 with the existing Expense.
 * Same id + different payload -> 409 IDEMPOTENCY_CONFLICT. Unknown type -> 404. Archived type -> 409 TYPE_ARCHIVED.
 * Payload equality compares typeId, amountMinor, direction (missing = expense), occurredAt and note (empty/missing note are equal).
 */
export const CreateExpenseRequestSchema = z.object({
  id: IdSchema,
  typeId: IdSchema,
  amountMinor: PositiveMinorSchema,
  direction: DirectionSchema.default("expense"),
  occurredAt: EpochMsSchema,
  note: noteSchema.nullish(),
});
/** Parsed form (direction always present). Stored outbox payloads use the input form: direction may be missing. */
export type CreateExpenseRequest = z.infer<typeof CreateExpenseRequestSchema>;
export type CreateExpenseInput = z.input<typeof CreateExpenseRequestSchema>;

/** PATCH /api/expenses/:id -> Expense. `note: null` clears it. Changing occurredAt recomputes localDate. */
export const UpdateExpenseRequestSchema = z
  .object({
    typeId: IdSchema,
    amountMinor: PositiveMinorSchema,
    // No default here: .partial() keeps defaults, but direction is declared optional without one so that a
    // note-only PATCH never resets an income entry.
    direction: DirectionSchema,
    occurredAt: EpochMsSchema,
    note: noteSchema.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "En az bir alan gerekli.");
export type UpdateExpenseRequest = z.infer<typeof UpdateExpenseRequestSchema>;
/** DELETE /api/expenses/:id -> 204; unknown id -> 404 (clients treat 404 on a queued DELETE as done). */

export const EXPENSE_PAGE_DEFAULT = 50;
export const EXPENSE_PAGE_MAX = 200;

/**
 * GET /api/expenses. `from`/`to` are inclusive local dates. typeIds/categoryIds are comma separated;
 * `direction` filters to one kind of entry; when both are given an expense matches if it satisfies either. Sorted by occurredAt DESC, id DESC.
 * `cursor` is the opaque `nextCursor` of the previous page.
 */
export const ListExpensesQuerySchema = z
  .object({
    from: LocalDateSchema.optional(),
    to: LocalDateSchema.optional(),
    direction: DirectionSchema.optional(),
    typeIds: csvOf(IdSchema),
    categoryIds: csvOf(IdSchema),
    cursor: z.string().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(EXPENSE_PAGE_MAX).default(EXPENSE_PAGE_DEFAULT),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "from, to değerinden sonra olamaz.", path: ["from"] });
export type ListExpensesQuery = z.infer<typeof ListExpensesQuerySchema>;

export const ExpenseListResponseSchema = z.object({
  expenses: z.array(ExpenseSchema),
  /** null on the last page. */
  nextCursor: z.string().nullable(),
});
export type ExpenseListResponse = z.infer<typeof ExpenseListResponseSchema>;
