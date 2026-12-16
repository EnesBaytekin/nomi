import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./errors";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Let requests fail fast instead of pausing: the UI shows cached data and the outbox covers writes.
      networkMode: "always",
      staleTime: 30_000,
      retry: (count, err) => count < 2 && !(err instanceof ApiError && err.status >= 400 && err.status < 500),
    },
  },
});

/** Query keys. Every user-scoped key starts with the user id so data never leaks between users. */
export const keys = {
  catalog: (userId: string) => ["catalog", userId] as const,
  /** Settings view: all types including archived ones. */
  fullCatalog: (userId: string) => ["fullCatalog", userId] as const,
  sessions: (userId: string) => ["sessions", userId] as const,
  catalogCache: (userId: string) => ["catalogCache", userId] as const,
  todayAll: (userId: string) => ["today", userId] as const,
  today: (userId: string, date: string) => ["today", userId, date] as const,
  /** Statistics (series, compare, salary). Invalidate this prefix after any expense or salary change. */
  stats: (userId: string) => ["stats", userId] as const,
  /** Paged expense lists of the statistics screen. */
  expenses: (userId: string) => ["expenses", userId] as const,
  /** Types (archived included) and categories; under the "catalog" prefix so catalog invalidation refreshes it. */
  catalogFull: (userId: string) => ["catalog", userId, "full"] as const,
};
