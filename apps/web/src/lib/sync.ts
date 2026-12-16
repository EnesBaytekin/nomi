import type { QueryClient } from "@tanstack/react-query";
import type { Expense } from "@nomi/shared";
import { auth, type AuthClient } from "./auth";
import { flushOutbox, type FlushClient, type FlushResult } from "./outboxFlush";
import { keys, queryClient } from "./queryClient";

export interface SyncDeps {
  auth: Pick<AuthClient, "getState" | "subscribe" | "resume"> & FlushClient;
  queryClient: QueryClient;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

const BACKOFF_MS = [5_000, 15_000, 30_000, 60_000, 120_000];

/** Flushes the outbox on open, on `online`, on resume, after a refresh and after each enqueue. */
export function createSync(deps: SyncDeps) {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let inflight: Promise<void> | null = null;
  let again = false;
  let timer: unknown = null;
  let failures = 0;
  let lastHasToken = false;

  function applyToCache(userId: string, r: FlushResult) {
    for (const e of r.created) addToToday(userId, e);
    if (r.deletedIds.length > 0) {
      const gone = new Set(r.deletedIds);
      deps.queryClient.setQueriesData<Expense[]>({ queryKey: keys.todayAll(userId) }, (old) =>
        old ? old.filter((e) => !gone.has(e.id)) : old,
      );
    }
    if (r.sent > 0) {
      void deps.queryClient.invalidateQueries({ queryKey: keys.todayAll(userId) });
      void deps.queryClient.invalidateQueries({ queryKey: keys.stats(userId) });
      void deps.queryClient.invalidateQueries({ queryKey: keys.expenses(userId) });
    }
  }

  function addToToday(userId: string, e: Expense) {
    deps.queryClient.setQueryData<Expense[]>(keys.today(userId, e.localDate), (old) =>
      old && !old.some((x) => x.id === e.id) ? [...old, e] : old,
    );
  }

  function schedule(delayMs: number) {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      void flush();
    }, delayMs);
  }

  async function run(): Promise<void> {
    const { user } = deps.auth.getState();
    if (!user) return;
    const result = await flushOutbox(user.id, deps.auth);
    applyToCache(user.id, result);
    if (result.blocked) {
      const backoff = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)] ?? 120_000;
      failures++;
      schedule(Math.max(backoff, (result.retryAfterSeconds ?? 0) * 1000));
    } else {
      failures = 0;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    }
  }

  /** Coalesces concurrent calls: at most one run in flight plus one queued re-run. */
  function flush(): Promise<void> {
    if (inflight) {
      again = true;
      return inflight;
    }
    inflight = (async () => {
      try {
        do {
          again = false;
          await run();
        } while (again);
      } catch {
        schedule(BACKOFF_MS[1] ?? 15_000);
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  async function resumeAndFlush() {
    await deps.auth.resume();
    await flush();
  }

  let started = false;
  function start() {
    if (started) return;
    started = true;
    deps.auth.subscribe(() => {
      const s = deps.auth.getState();
      if (s.hasToken && !lastHasToken) void flush();
      lastHasToken = s.hasToken;
    });
    window.addEventListener("online", () => void resumeAndFlush());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void resumeAndFlush();
    });
    void flush();
  }

  return { start, flush };
}

export const sync = createSync({ auth, queryClient });
