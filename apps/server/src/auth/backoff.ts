import type { Clock } from "../clock.js";

export interface BackoffOptions {
  /** Attempts allowed before any delay applies. */
  free: number;
  /** First delay after the free attempts, doubling each further attempt. */
  baseMs: number;
  /** Delay ceiling. Bounds how long anyone can be held off by someone else's attempts. */
  capMs: number;
  /** An entry untouched this long is forgotten. */
  decayMs: number;
  /** Hard cap on tracked keys (memory bound). */
  maxKeys: number;
}

interface Entry {
  attempts: number;
  lastAt: number;
  blockedUntil: number;
}

/**
 * Per-key exponential backoff with bounded memory. Blocked requests do NOT extend the block (only admitted
 * attempts count), so a flood cannot hold a key blocked beyond `capMs`.
 */
export class Backoff {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly clock: Clock,
    readonly options: BackoffOptions,
  ) {}

  get size(): number {
    return this.entries.size;
  }

  /** Seconds to wait, or 0 when the key may proceed. */
  retryAfterMs(key: string): number {
    const e = this.entries.get(key);
    if (!e) return 0;
    return Math.max(0, e.blockedUntil - this.clock.now());
  }

  /** Records an admitted attempt and computes the next block. */
  hit(key: string): void {
    const now = this.clock.now();
    let e = this.entries.get(key);
    if (e && now - e.lastAt > this.options.decayMs) e = undefined;
    if (!e) {
      this.makeRoom(now);
      e = { attempts: 0, lastAt: now, blockedUntil: 0 };
    }
    e.attempts += 1;
    e.lastAt = now;
    const over = e.attempts - this.options.free;
    e.blockedUntil = over > 0 ? now + Math.min(this.options.capMs, this.options.baseMs * 2 ** Math.min(over - 1, 30)) : 0;
    // Re-insert so Map order approximates least-recently-used.
    this.entries.delete(key);
    this.entries.set(key, e);
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  private makeRoom(now: number): void {
    if (this.entries.size < this.options.maxKeys) return;
    for (const [k, e] of this.entries) {
      if (now - e.lastAt > this.options.decayMs) this.entries.delete(k);
    }
    // Still full: drop least recently used.
    while (this.entries.size >= this.options.maxKeys) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }
}
