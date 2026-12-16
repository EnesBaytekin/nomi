import type { CreateExpenseRequest } from "@nomi/shared";
import { inTx, req, STORE_OUTBOX } from "./db";

/**
 * Outbox of unsent expense writes, kept in IndexedDB and tagged by user.
 *
 * Invariants:
 * - `enqueueCreate` resolves only after the item is committed (write first, then send).
 * - A create is marked `attempted` in the same transaction that claims it, before any request is made.
 *   `undoExpense` runs in its own transaction, so it sees either "not attempted" (item is removed) or
 *   "attempted" (a DELETE is queued behind the create). Never both.
 * - Items are processed in `seq` order. `failed` items are kept (never dropped silently) and skipped.
 */
export interface OutboxFailure {
  status: number;
  code: string | null;
  message: string;
}

export interface OutboxItem {
  seq: number;
  userId: string;
  kind: "create" | "delete";
  expenseId: string;
  /** Present for creates. */
  payload?: CreateExpenseRequest;
  /** pending = will be (re)tried; failed = permanent rejection, waiting for the user. */
  state: "pending" | "failed";
  /** A request for this item may have reached the server. */
  attempted: boolean;
  attempts: number;
  /** Last failure (retryable or permanent). */
  error?: OutboxFailure;
  createdAt: number;
}

// ---------- change notifications (this tab + other tabs) ----------
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (channel === null && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("nomi-outbox");
    channel.onmessage = () => {
      for (const l of [...listeners]) l();
    };
  }
  return channel;
}

export function subscribeOutbox(fn: () => void): () => void {
  getChannel();
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function notify() {
  for (const l of [...listeners]) l();
  getChannel()?.postMessage(1);
}

// ---------- operations ----------
async function allForUser(tx: IDBTransaction, userId: string): Promise<OutboxItem[]> {
  const items = await req(tx.objectStore(STORE_OUTBOX).index("byUser").getAll(userId) as IDBRequest<OutboxItem[]>);
  return items.sort((a, b) => a.seq - b.seq);
}

export async function listOutbox(userId: string): Promise<OutboxItem[]> {
  return inTx([STORE_OUTBOX], "readonly", (tx) => allForUser(tx, userId));
}

export async function enqueueCreate(userId: string, payload: CreateExpenseRequest): Promise<OutboxItem> {
  const item: Omit<OutboxItem, "seq"> = {
    userId,
    kind: "create",
    expenseId: payload.id,
    payload,
    state: "pending",
    attempted: false,
    attempts: 0,
    createdAt: Date.now(),
  };
  const seq = await inTx([STORE_OUTBOX], "readwrite", (tx) => req(tx.objectStore(STORE_OUTBOX).add(item)));
  notify();
  return { ...item, seq: seq as number };
}

export type UndoResult = "removed" | "delete-queued";

/** "Geri al". Unsent and never attempted: just remove. Otherwise queue a DELETE after the create. */
export async function undoExpense(userId: string, expenseId: string): Promise<UndoResult> {
  const result = await inTx([STORE_OUTBOX], "readwrite", async (tx) => {
    const store = tx.objectStore(STORE_OUTBOX);
    const items = await allForUser(tx, userId);
    const create = items.find((i) => i.kind === "create" && i.expenseId === expenseId);
    if (create && (!create.attempted || create.state === "failed")) {
      await req(store.delete(create.seq));
      return "removed" as const;
    }
    if (items.some((i) => i.kind === "delete" && i.expenseId === expenseId)) return "delete-queued" as const;
    const del: Omit<OutboxItem, "seq"> = {
      userId,
      kind: "delete",
      expenseId,
      state: "pending",
      attempted: false,
      attempts: 0,
      createdAt: Date.now(),
    };
    await req(store.add(del));
    return "delete-queued" as const;
  });
  notify();
  return result;
}

/** Atomically picks the first pending item of the user and marks it attempted. */
export async function claimNext(userId: string): Promise<OutboxItem | null> {
  return inTx([STORE_OUTBOX], "readwrite", async (tx) => {
    const next = (await allForUser(tx, userId)).find((i) => i.state === "pending");
    if (!next) return null;
    const claimed = { ...next, attempted: true, attempts: next.attempts + 1 };
    await req(tx.objectStore(STORE_OUTBOX).put(claimed));
    return claimed;
  });
}

/**
 * This claim never sent a request (wrong account): undo the claim. An earlier attempt may still have reached
 * the server, so `attempted` only goes back to false when this was the first one.
 */
export const releaseItem = (seq: number) =>
  patchItem(seq, (i) => ({ ...i, attempted: i.attempts > 1, attempts: Math.max(0, i.attempts - 1) }));

export async function completeItem(seq: number): Promise<void> {
  await inTx([STORE_OUTBOX], "readwrite", (tx) => req(tx.objectStore(STORE_OUTBOX).delete(seq)));
  notify();
}

async function patchItem(seq: number, patch: (i: OutboxItem) => OutboxItem): Promise<void> {
  await inTx([STORE_OUTBOX], "readwrite", async (tx) => {
    const store = tx.objectStore(STORE_OUTBOX);
    const cur = (await req(store.get(seq))) as OutboxItem | undefined;
    if (cur) await req(store.put(patch(cur)));
  });
  notify();
}

/** Retryable failure: stays pending, remember why. */
export const recordRetryable = (seq: number, error: OutboxFailure) =>
  patchItem(seq, (i) => ({ ...i, state: "pending", error }));

/** Permanent failure: kept and visible until the user fixes or discards it. */
export const markFailed = (seq: number, error: OutboxFailure) =>
  patchItem(seq, (i) => ({ ...i, state: "failed", error }));

/** Fix a failed create by choosing another type; it becomes pending again. */
export const changeType = (seq: number, typeId: string) =>
  patchItem(seq, (i) =>
    i.payload ? { ...i, payload: { ...i.payload, typeId }, state: "pending", error: undefined } : i,
  );

export async function discardItem(seq: number): Promise<void> {
  await completeItem(seq);
}

export async function countUnsent(userId: string): Promise<number> {
  return (await listOutbox(userId)).length;
}
