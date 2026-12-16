import { z } from "zod";
import { csvOf, HexColorSchema, IdSchema, LocalDateSchema, MonthSchema, NonNegativeMinorSchema } from "./common.js";
import { CategoryKindSchema } from "./catalog.js";

export const STATS_MAX_IDS = 5;
export const STATS_MAX_RANGE_DAYS = 3660;

export const BucketSchema = z.enum(["day", "week", "month"]);
export const GroupBySchema = z.enum(["none", "type", "category"]);
export const CompareGroupBySchema = z.enum(["type", "category"]);
/** spending = kind 'spending' only (default); investment = kind 'investment' only; all = both. */
export const StatsScopeSchema = z.enum(["spending", "investment", "all"]);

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
  amounts: z.array(NonNegativeMinorSchema),
  totalMinor: NonNegativeMinorSchema,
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
  totals: z.array(NonNegativeMinorSchema),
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
 * deltaMinor = current - base. percent = deltaMinor / base * 100 rounded to 1 decimal, or null when base is 0.
 * isNew = base is 0 and current > 0 ("yeni").
 */
export const ComparisonSchema = z.object({
  baseMinor: NonNegativeMinorSchema,
  deltaMinor: z.number().int(),
  percent: z.number().nullable(),
  isNew: z.boolean(),
});
export type Comparison = z.infer<typeof ComparisonSchema>;

export const CompareItemSchema = z.object({
  id: IdSchema.nullable(), // null for the grand-total row
  name: z.string(),
  color: z.string().nullable(),
  currentMinor: NonNegativeMinorSchema,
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
   * first expense (any kind, by local date). Months after that with no spending count as zero.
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
  amountMinor: NonNegativeMinorSchema,
});
export type SalaryCategoryAmount = z.infer<typeof SalaryCategoryAmountSchema>;

export const SalaryResponseSchema = z.object({
  month: MonthSchema,
  /** Effective salary (explicit or carried forward); null when none was ever set on/before this month. */
  salaryMinor: NonNegativeMinorSchema.nullable(),
  /** Month the salary value was set in (equals `month` when explicit); null when salaryMinor is null. */
  salarySourceMonth: MonthSchema.nullable(),
  /** Non-investment categories with spending > 0, largest first. */
  spendingByCategory: z.array(SalaryCategoryAmountSchema),
  /** Investment categories with amount > 0, largest first. */
  investmentByCategory: z.array(SalaryCategoryAmountSchema),
  spendingMinor: NonNegativeMinorSchema,
  investmentMinor: NonNegativeMinorSchema,
  /** salaryMinor - spending - investment; can be negative. null when salary is missing. */
  remainderMinor: z.number().int().nullable(),
  /** max(0, spending + investment - salary); 0 when salary is missing. */
  overspentMinor: NonNegativeMinorSchema,
});
export type SalaryResponse = z.infer<typeof SalaryResponseSchema>;
