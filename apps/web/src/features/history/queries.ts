import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { ExpenseListResponseSchema, ExpenseSchema, type UpdateExpenseRequest } from "@nomi/shared";
import { api } from "../../lib/api";
import { keys } from "../../lib/queryClient";
import { useInvalidateMoney } from "../stats/queries";
import { filtersKey, type HistoryFilters } from "./filters";

export const HISTORY_PAGE_SIZE = 50;

/** Paged list, newest first. Lives under the expenses key prefix, so every money change refreshes it. */
export function useHistoryPages(userId: string, f: HistoryFilters) {
  return useInfiniteQuery({
    queryKey: [...keys.expenses(userId), "history", filtersKey(f)] as const,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ limit: String(HISTORY_PAGE_SIZE) });
      if (f.from) qs.set("from", f.from);
      if (f.to) qs.set("to", f.to);
      if (f.direction) qs.set("direction", f.direction);
      if (f.typeIds.length) qs.set("typeIds", f.typeIds.join(","));
      if (f.categoryIds.length) qs.set("categoryIds", f.categoryIds.join(","));
      if (pageParam) qs.set("cursor", pageParam);
      return api.get(`/api/expenses?${qs}`, { schema: ExpenseListResponseSchema });
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

/** After the edit, stats, bounds, today and history all refresh (they share these key prefixes). */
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
