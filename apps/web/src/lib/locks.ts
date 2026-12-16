/**
 * Runs `fn` while holding a named lock. Uses navigator.locks (cross-tab) when available,
 * otherwise falls back to an in-tab promise chain. All callers of the same name are serialised.
 */
export interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

const chains = new Map<string, Promise<unknown>>();

function inTabLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(name) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  chains.set(name, tail);
  void tail.then(() => {
    if (chains.get(name) === tail) chains.delete(name);
  });
  return run;
}

export function withLock<T>(name: string, fn: () => Promise<T>, locks?: LockManagerLike | null): Promise<T> {
  const manager = locks === undefined ? (typeof navigator !== "undefined" ? navigator.locks : undefined) : locks;
  if (manager && typeof manager.request === "function") {
    return manager.request(name, fn);
  }
  return inTabLock(name, fn);
}
