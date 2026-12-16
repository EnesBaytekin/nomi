import { ERROR_MESSAGES, ExpenseSchema, type Expense } from "@nomi/shared";
import { ApiError } from "./errors";
import { withLock, type LockManagerLike } from "./locks";
import {
  claimNext,
  completeItem,
  markFailed,
  recordRetryable,
  type OutboxFailure,
  type OutboxItem,
} from "./outbox";

export const FLUSH_LOCK = "nomi-outbox-flush";

/** Retryable: network, 5xx, 429, timeouts and auth. Everything else is a permanent rejection. */
export function isRetryable(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  const s = err.status;
  return s === 0 || s >= 500 || s === 429 || s === 408 || s === 401 || s === 403;
}

export interface FlushClient {
  post(path: string, body?: unknown): Promise<unknown>;
  delete(path: string): Promise<unknown>;
}

export interface FlushResult {
  created: Expense[];
  /** Ids whose DELETE completed (including 404). */
  deletedIds: string[];
  sent: number;
  failedPermanently: number;
  /** A retryable failure stopped the run. */
  blocked: boolean;
  retryAfterSeconds: number | null;
}

function failureOf(err: unknown): OutboxFailure {
  if (err instanceof ApiError) {
    return {
      status: err.status,
      code: err.code,
      message: err.code ? ERROR_MESSAGES[err.code] : err.status === 0 ? "Sunucuya ulaşılamıyor." : err.message,
    };
  }
  return { status: 0, code: null, message: "Beklenmeyen bir hata oluştu." };
}

async function sendItem(client: FlushClient, item: OutboxItem): Promise<Expense | null> {
  if (item.kind === "create") {
    const body = await client.post("/api/expenses", item.payload);
    const parsed = ExpenseSchema.safeParse(body);
    return parsed.success ? parsed.data : null;
  }
  await client.delete(`/api/expenses/${encodeURIComponent(item.expenseId)}`);
  return null;
}

/**
 * Sends the user's pending items strictly in order. A retryable failure stops the run (order is kept);
 * a permanent failure marks that item `failed` and moves on, so it never blocks later items.
 * Serialised across tabs with a lock; creates are idempotent by UUID, so a crash mid-send is safe.
 */
export function flushOutbox(
  userId: string,
  client: FlushClient,
  locks?: LockManagerLike | null,
): Promise<FlushResult> {
  return withLock(
    FLUSH_LOCK,
    async () => {
      const result: FlushResult = {
        created: [],
        deletedIds: [],
        sent: 0,
        failedPermanently: 0,
        blocked: false,
        retryAfterSeconds: null,
      };
      for (;;) {
        const item = await claimNext(userId);
        if (!item) break;
        try {
          const expense = await sendItem(client, item);
          await completeItem(item.seq);
          result.sent++;
          if (expense) result.created.push(expense);
          if (item.kind === "delete") result.deletedIds.push(item.expenseId);
        } catch (err) {
          if (item.kind === "delete" && err instanceof ApiError && err.status === 404) {
            await completeItem(item.seq);
            result.deletedIds.push(item.expenseId);
            continue;
          }
          if (isRetryable(err)) {
            await recordRetryable(item.seq, failureOf(err));
            result.blocked = true;
            if (err instanceof ApiError) result.retryAfterSeconds = err.retryAfterSeconds;
            break;
          }
          await markFailed(item.seq, failureOf(err));
          result.failedPermanently++;
        }
      }
      return result;
    },
    locks,
  );
}
