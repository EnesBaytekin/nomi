import { isIPv6 } from "node:net";
import type { Clock } from "../clock.js";
import { Backoff } from "./backoff.js";

const MINUTE = 60_000;
const MAX_KNOWN_IPS = 5;

/** IPv4 as-is; IPv4-mapped IPv6 unwrapped; other IPv6 reduced to its /64 so one host cannot rotate addresses. */
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!isIPv6(ip)) return ip;
  const [head = "", tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return groups
    .slice(0, 4)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":") + "::/64";
}

/**
 * Login throttle: backoff per client IP and per submitted username (lowercased; the same whether or not the
 * account exists, so responses reveal nothing).
 *
 * Anti-lockout: a username's backoff is short (capped at 30 s) and does not apply to IPs that recently logged
 * in successfully as that user, so an attacker hammering the owner's username cannot lock the owner out from
 * the owner's usual network. The per-IP backoff (up to 10 min) only affects the attacker's own address.
 */
export class LoginThrottle {
  private readonly byIp: Backoff;
  private readonly byUser: Backoff;
  private readonly knownIps = new Map<string, string[]>();
  private readonly maxKeys: number;

  constructor(
    private readonly clock: Clock,
    maxKeys = 10_000,
  ) {
    this.maxKeys = maxKeys;
    this.byIp = new Backoff(clock, { free: 10, baseMs: 1000, capMs: 10 * MINUTE, decayMs: 30 * MINUTE, maxKeys });
    this.byUser = new Backoff(clock, { free: 5, baseMs: 1000, capMs: 30_000, decayMs: 15 * MINUTE, maxKeys });
  }

  private static user(username: string): string {
    return username.trim().toLowerCase().slice(0, 64);
  }

  /** Returns the Retry-After in whole seconds when blocked, otherwise null and the attempt is counted. */
  admit(ip: string, username: string): number | null {
    const ipK = ipKey(ip);
    const userK = LoginThrottle.user(username);
    const trusted = this.knownIps.get(userK)?.includes(ipK) ?? false;
    const wait = Math.max(this.byIp.retryAfterMs(ipK), trusted ? 0 : this.byUser.retryAfterMs(userK));
    if (wait > 0) return Math.max(1, Math.ceil(wait / 1000));
    this.byIp.hit(ipK);
    if (!trusted) this.byUser.hit(userK);
    return null;
  }

  succeed(ip: string, username: string): void {
    const ipK = ipKey(ip);
    const userK = LoginThrottle.user(username);
    this.byIp.reset(ipK);
    this.byUser.reset(userK);
    const list = (this.knownIps.get(userK) ?? []).filter((k) => k !== ipK);
    list.push(ipK);
    this.knownIps.delete(userK);
    this.knownIps.set(userK, list.slice(-MAX_KNOWN_IPS));
    while (this.knownIps.size > this.maxKeys) {
      const oldest = this.knownIps.keys().next();
      if (oldest.done) break;
      this.knownIps.delete(oldest.value);
    }
  }

  /** Tracked key counts (tests assert the memory bound). */
  get sizes(): { ip: number; user: number; known: number } {
    return { ip: this.byIp.size, user: this.byUser.size, known: this.knownIps.size };
  }
}

/** Backoff for current-password guesses on POST /api/auth/password, keyed by user id. */
export function createPasswordChangeBackoff(clock: Clock): Backoff {
  return new Backoff(clock, { free: 5, baseMs: 1000, capMs: 5 * MINUTE, decayMs: 30 * MINUTE, maxKeys: 10_000 });
}
