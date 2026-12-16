import { z } from "zod";
import { csvOf, HexColorSchema, IdSchema, LocalDateSchema, MonthSchema, NonNegativeMinorSchema, SignedMinorSchema } from "./common.js";
import { CategoryKindSchema } from "./catalog.js";

export const STATS_MAX_IDS = 5;
export const STATS_MAX_RANGE_DAYS = 3660;

export const BucketSchema = z.enum(["day", "week", "month"]);
export const GroupBySchema = z.enum(["none", "type", "category"]);
export const CompareGroupBySchema = z.enum(["type", "category"]);
/**
 * spending = kind 'spending' only (default); investment = kind 'investment' only; income = kind 'income' only;
 * all = spending + investment (unchanged meaning, income excluded).
 * Natural sign: spending/investment nets are expenses minus income entries, income nets are income minus expenses.
 * Any net can be negative (e.g. a refund on a day without spending).
 */
export const StatsScopeSchema = z.enum(["spending", "investment", "income", "all"]);

/**
 * GET /api/stats/series. Range is inclusive local dates, at most STATS_MAX_RANGE_DAYS days.
 * `ids` (type ids for groupBy=type, category ids for groupBy=category, max 5) restricts the series;
 * ignored for groupBy=none. `scope` is an addition to the documented query (default spending);
 * an explicit `ids` list overrides scope.
 */
export const SeriesQuerySchema = z
  .object({
    from: LocalDateSchema,
    to: LocalDateSchema,
    bucket: BucketSchema.default("day"),
    groupBy: GroupBySchema.default("none"),
    ids: csvOf(IdSchema, STATS_MAX_IDS),
    scope: StatsScopeSchema.default("spending"),
  })
  .refine((q) => q.from <= q.to, { message: "from, to değerinden sonra olamaz.", path: ["from"] });
export type SeriesQuery = z.infer<typeof SeriesQuerySchema>;

export const SeriesItemSchema = z.object({
  /** Type/category id; null when groupBy=none. */
  id: IdSchema.nullable(),
  /** Type/category name; null when groupBy=none. */
  name: z.string().nullable(),
  /** Category color (also for types: their category's color); null when groupBy=none. */
  color: HexColorSchema.or(z.string()).nullable(),
  /** Aligned with `buckets`; zero-filled. */
  amounts: z.array(SignedMinorSchema),
  totalMinor: SignedMinorSchema,
});
export type SeriesItem = z.infer<typeof SeriesItemSchema>;

export const SeriesResponseSchema = z.object({
  from: LocalDateSchema,
  to: LocalDateSchema,
  bucket: BucketSchema,
  groupBy: GroupBySchema,
  /** Bucket start dates (Monday for week, first of month for month); the first one may precede `from`. */
  buckets: z.array(LocalDateSchema),
  /** Sum of all series per bucket (groupBy=none: the single series' amounts). */
  totals: z.array(SignedMinorSchema),
  series: z.array(SeriesItemSchema),
});
export type SeriesResponse = z.infer<typeof SeriesResponseSchema>;

/** GET /api/stats/compare. `ids` optionally restricts items (max 5). */
export const CompareQuerySchema = z.object({
  month: MonthSchema,
  groupBy: CompareGroupBySchema.default("category"),
  ids: csvOf(IdSchema, STATS_MAX_IDS),
});
export type CompareQuery = z.infer<typeof CompareQuerySchema>;

/**
 * Comparison of `current` against a base value (all integer kuruş).
 * deltaMinor = current - base. percent = deltaMinor / base * 100 rounded to 1 decimal, or null when base <= 0.
 * isNew = base is 0 and current > 0 ("yeni").
 */
export const ComparisonSchema = z.object({
  baseMinor: SignedMinorSchema,
  deltaMinor: z.number().int(),
  percent: z.number().nullable(),
  isNew: z.boolean(),
});
export type Comparison = z.infer<typeof ComparisonSchema>;

export const CompareItemSchema = z.object({
  id: IdSchema.nullable(), // null for the grand-total row
  name: z.string(),
  color: z.string().nullable(),
  currentMinor: SignedMinorSchema,
  /**
   * vs. the previous month: days 1..comparedDays (clamped to its length) when `month` is the current month,
   * the whole previous month when `month` is finished.
   */
  vsPreviousMonth: ComparisonSchema,
  /**
   * vs. average (rounded half up to whole kuruş) over the eligible months among the previous 3 (see `averageMonths`).
   * Day range per month as for vsPreviousMonth. Base is 0 when no month is eligible.
   */
  vsAverage3Months: ComparisonSchema,
});
export type CompareItem = z.infer<typeof CompareItemSchema>;

export const CompareResponseSchema = z.object({
  month: MonthSchema,
  previousMonth: MonthSchema,
  /** Days 1..comparedDays of `month` are counted: today's day-of-month for the current month, full length for past months. */
  comparedDays: z.number().int().min(1).max(31),
  /**
   * How many of the previous 3 months enter the average (0-3): only months not earlier than the month of the user's
   * first expense entry (direction expense, by local date). Months after that with no spending count as zero.
   */
  averageMonths: z.number().int().min(0).max(3),
  groupBy: CompareGroupBySchema,
  total: CompareItemSchema,
  /** Spending only, ranked by vsPreviousMonth.deltaMinor descending (biggest increase first). */
  items: z.array(CompareItemSchema),
});
export type CompareResponse = z.infer<typeof CompareResponseSchema>;

/** GET /api/stats/salary */
export const SalaryQuerySchema = z.object({ month: MonthSchema });
export type SalaryQuery = z.infer<typeof SalaryQuerySchema>;

export const SalaryCategoryAmountSchema = z.object({
  categoryId: IdSchema,
  name: z.string(),
  color: z.string(),
  kind: CategoryKindSchema,
  /** Natural-sign net of the month; never 0 in responses; can be negative. */
  amountMinor: SignedMinorSchema,
});
export type SalaryCategoryAmount = z.infer<typeof SalaryCategoryAmountSchema>;

export const SalaryResponseSchema = z.object({
  month: MonthSchema,
  /** Effective salary (explicit or carried forward); null when none was ever set on/before this month. */
  salaryMinor: NonNegativeMinorSchema.nullable(),
  /** Month the salary value was set in (equals `month` when explicit); null when salaryMinor is null. */
  salarySourceMonth: MonthSchema.nullable(),
  /** Spending-kind categories with a non-zero net (negatives included), largest first. */
  spendingByCategory: z.array(SalaryCategoryAmountSchema),
  /** Investment-kind categories with a non-zero net (negatives included), largest first. */
  investmentByCategory: z.array(SalaryCategoryAmountSchema),
  /** Income-kind categories with a non-zero net (negatives included), largest first. */
  incomeByCategory: z.array(SalaryCategoryAmountSchema),
  /** Totals are summed over all rows before zero rows are dropped; each can be negative. */
  spendingMinor: SignedMinorSchema,
  investmentMinor: SignedMinorSchema,
  /** Net of income-kind categories (income entries minus expense entries on them). */
  extraIncomeMinor: SignedMinorSchema,
  /**
   * salary + extraIncome - spending - investment; can be negative. null when salary is missing AND extraIncome is 0
   * (a missing salary counts as 0 otherwise).
   */
  remainderMinor: SignedMinorSchema.nullable(),
  /** max(0, -remainder); 0 when remainder is null. */
  overspentMinor: NonNegativeMinorSchema,
});
export type SalaryResponse = z.infer<typeof SalaryResponseSchema>;

/** GET /api/stats/bounds -> date of the first entry of any direction, null when there are none. */
export const BoundsResponseSchema = z.object({ firstDate: LocalDateSchema.nullable() });
export type BoundsResponse = z.infer<typeof BoundsResponseSchema>;
