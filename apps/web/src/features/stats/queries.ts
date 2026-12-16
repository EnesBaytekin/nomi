import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BoundsResponseSchema,
  CategoryListResponseSchema,
  CompareResponseSchema,
  ExpenseListResponseSchema,
  ExpenseSchema,
  PutIncomeResponseSchema,
  SalaryResponseSchema,
  SeriesResponseSchema,
  TypeListResponseSchema,
  type Bucket,
  type Category,
  type ExpenseType,
  type UpdateExpenseRequest,
} from "@nomi/shared";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { keys } from "../../lib/queryClient";

export interface FullCatalog {
  categories: Category[];
  /** Archived types included. */
  types: ExpenseType[];
  typeById: Map<string, ExpenseType>;
  categoryById: Map<string, Category>;
}

export function useFullCatalog(userId: string) {
  return useQuery({
    queryKey: keys.catalogFull(userId),
    queryFn: async (): Promise<FullCatalog> => {
      const [t, c] = await Promise.all([
        api.get("/api/types?includeArchived=true", { schema: TypeListResponseSchema }),
        api.get("/api/categories", { schema: CategoryListResponseSchema }),
      ]);
      const types = [...t.types].sort((a, b) => a.sortOrder - b.sortOrder);
      const categories = [...c.categories].sort((a, b) => a.sortOrder - b.sortOrder);
      return {
        types,
        categories,
        typeById: new Map(types.map((x) => [x.id, x])),
        categoryById: new Map(categories.map((x) => [x.id, x])),
      };
    },
  });
}

export type StatsScope = "spending" | "investment" | "all";
export type GroupBy = "none" | "type" | "category";

export interface SeriesParams {
  from: string;
  to: string;
  bucket: Bucket;
  groupBy: GroupBy;
  ids?: string[];
  scope?: StatsScope;
}

export function useSeries(userId: string, p: SeriesParams, enabled = true) {
  const ids = p.ids?.join(",") ?? "";
  const scope = p.scope ?? "spending";
  return useQuery({
    queryKey: [...keys.stats(userId), "series", p.from, p.to, p.bucket, p.groupBy, ids, scope] as const,
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => {
      const qs = new URLSearchParams({ from: p.from, to: p.to, bucket: p.bucket, groupBy: p.groupBy, scope });
      if (ids) qs.set("ids", ids);
      return api.get(`/api/stats/series?${qs}`, { schema: SeriesResponseSchema });
    },
  });
}

/** Date of the user's first entry (any direction), null when there is none. */
export function useBounds(userId: string) {
  return useQuery({
    queryKey: [...keys.stats(userId), "bounds"] as const,
    queryFn: () => api.get("/api/stats/bounds", { schema: BoundsResponseSchema }),
  });
}

export interface HistoryParams {
  /** Whole-history daily range from `historyRange`; zooming never changes it, so zooming never refetches. */
  from: string;
  to: string;
  /** "none" = total spending; otherwise `ids` (at most 5) of that kind. */
  groupBy: GroupBy;
  ids?: string[];
}

/** One daily series over the whole history, for the total or for the chosen ids. Part of the stats key prefix. */
export function useHistory(userId: string, p: HistoryParams | null) {
  const ids = p?.ids?.join(",") ?? "";
  return useQuery({
    queryKey: [...keys.stats(userId), "history", p?.from, p?.to, p?.groupBy, ids] as const,
    enabled: p !== null,
    placeholderData: keepPreviousData,
    queryFn: () => {
      if (!p) throw new Error("history range missing");
      const qs = new URLSearchParams({ from: p.from, to: p.to, bucket: "day", groupBy: p.groupBy, scope: "spending" });
      if (p.groupBy !== "none" && ids) qs.set("ids", ids);
      return api.get(`/api/stats/series?${qs}`, { schema: SeriesResponseSchema });
    },
  });
}

export function useCompare(userId: string, month: string, groupBy: "type" | "category") {
  return useQuery({
    queryKey: [...keys.stats(userId), "compare", month, groupBy] as const,
    queryFn: () => api.get(`/api/stats/compare?month=${month}&groupBy=${groupBy}`, { schema: CompareResponseSchema }),
  });
}

export function useSalary(userId: string, month: string) {
  return useQuery({
    queryKey: [...keys.stats(userId), "salary", month] as const,
    queryFn: () => api.get(`/api/stats/salary?month=${month}`, { schema: SalaryResponseSchema }),
  });
}

export interface ExpenseFilters {
  from: string;
  to: string;
  typeIds: string[];
  categoryIds: string[];
}

export function useExpensePages(userId: string, f: ExpenseFilters) {
  return useInfiniteQuery({
    queryKey: [...keys.expenses(userId), "list", f.from, f.to, f.typeIds.join(","), f.categoryIds.join(",")] as const,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ limit: "50" });
      if (f.from) qs.set("from", f.from);
      if (f.to) qs.set("to", f.to);
      if (f.typeIds.length) qs.set("typeIds", f.typeIds.join(","));
      if (f.categoryIds.length) qs.set("categoryIds", f.categoryIds.join(","));
      if (pageParam) qs.set("cursor", pageParam);
      return api.get(`/api/expenses?${qs}`, { schema: ExpenseListResponseSchema });
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** After any change to expenses or salary: statistics, lists and the entry screen's today total refresh. */
export function useInvalidateMoney(userId: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.stats(userId) }),
      qc.invalidateQueries({ queryKey: keys.expenses(userId) }),
      qc.invalidateQueries({ queryKey: keys.todayAll(userId) }),
    ]);
}

export function useUpdateExpense(userId: string) {
  const invalidate = useInvalidateMoney(userId);
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateExpenseRequest }) =>
      api.patch(`/api/expenses/${id}`, patch, { schema: ExpenseSchema }),
    onSuccess: () => invalidate(),
  });
}

export function useDeleteExpense(userId: string) {
  const invalidate = useInvalidateMoney(userId);
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/expenses/${id}`),
    onSuccess: () => invalidate(),
  });
}

export function usePutSalary(userId: string) {
  const invalidate = useInvalidateMoney(userId);
  return useMutation({
    mutationFn: ({ month, amountMinor }: { month: string; amountMinor: number }) =>
      api.put(`/api/incomes/${month}`, { amountMinor }, { schema: PutIncomeResponseSchema }),
    onSuccess: () => invalidate(),
  });
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}
