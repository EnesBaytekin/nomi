import { useQuery } from "@tanstack/react-query";
import {
  CategoryListResponseSchema,
  ExpenseListResponseSchema,
  TypeListResponseSchema,
  localDateForInstant,
  type Expense,
} from "@nomi/shared";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api";
import { auth, type AuthState } from "./auth";
import { loadCatalog, saveCatalog, type Catalog } from "./catalogCache";
import { listOutbox, subscribeOutbox, type OutboxItem } from "./outbox";
import { keys } from "./queryClient";

export function useAuthState(): AuthState {
  return useSyncExternalStore(auth.subscribe, auth.getState);
}

/** Unsent items (pending and failed) of one user, live across tabs. */
export function useOutboxItems(userId: string | null): OutboxItem[] {
  const [items, setItems] = useState<OutboxItem[]>([]);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    const load = () =>
      void listOutbox(userId)
        .then((v) => alive && setItems(v))
        .catch(() => undefined);
    load();
    const off = subscribeOutbox(load);
    return () => {
      alive = false;
      off();
    };
  }, [userId]);
  return userId ? items : [];
}

/** Active types + categories. Cached copy (per user, in IndexedDB) renders first, the server value replaces it. */
export function useCatalog(userId: string): { catalog: Catalog | null; loading: boolean; error: boolean } {
  const cached = useQuery({
    queryKey: keys.catalogCache(userId),
    queryFn: () => loadCatalog(userId),
    staleTime: Infinity,
    gcTime: 0,
  });
  const live = useQuery({
    queryKey: keys.catalog(userId),
    queryFn: async (): Promise<Catalog> => {
      const [t, c] = await Promise.all([
        api.get("/api/types", { schema: TypeListResponseSchema }),
        api.get("/api/categories", { schema: CategoryListResponseSchema }),
      ]);
      const catalog = {
        types: t.types.filter((x) => x.archivedAt === null).sort((a, b) => a.sortOrder - b.sortOrder),
        categories: c.categories,
      };
      void saveCatalog(userId, catalog);
      return catalog;
    },
  });
  const catalog = live.data ?? cached.data ?? null;
  return { catalog, loading: !catalog && (cached.isPending || live.isPending), error: !catalog && live.isError };
}

/** Current time in ms, refreshed on an interval (render code must not call Date.now() itself). */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Today's date in the user's timezone, refreshed every 30 s so it rolls over at midnight. */
export function useToday(timeZone: string): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return localDateForInstant(now, timeZone);
}

/** All of today's expenses known to the server (follows cursors; a day rarely exceeds one page). */
export function useTodayExpenses(userId: string, date: string) {
  return useQuery({
    queryKey: keys.today(userId, date),
    queryFn: async (): Promise<Expense[]> => {
      const out: Expense[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 5; page++) {
        const qs = new URLSearchParams({ from: date, to: date, limit: "200" });
        if (cursor) qs.set("cursor", cursor);
        const res = await api.get(`/api/expenses?${qs}`, { schema: ExpenseListResponseSchema });
        out.push(...res.expenses);
        cursor = res.nextCursor;
        if (!cursor) break;
      }
      return out;
    },
  });
}
