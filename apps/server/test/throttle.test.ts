import { describe, expect, it } from "vitest";
import { Backoff } from "../src/auth/backoff.js";
import { LoginThrottle, ipKey } from "../src/auth/login-throttle.js";
import { createFixedClock } from "../src/clock.js";

describe("Backoff", () => {
  it("bounds memory and forgets idle keys", () => {
    const clock = createFixedClock(0);
    const b = new Backoff(clock, { free: 1, baseMs: 1000, capMs: 8000, decayMs: 1000, maxKeys: 100 });
    for (let i = 0; i < 10_000; i++) b.hit(`k${i}`);
    expect(b.size).toBeLessThanOrEqual(100);
  });

  it("doubles up to the cap and decays", () => {
    const clock = createFixedClock(0);
    const b = new Backoff(clock, { free: 1, baseMs: 1000, capMs: 4000, decayMs: 60_000, maxKeys: 10 });
    const delays: number[] = [];
    for (let i = 0; i < 6; i++) {
      b.hit("k");
      delays.push(b.retryAfterMs("k"));
      clock.advance(b.retryAfterMs("k"));
    }
    expect(delays).toEqual([0, 1000, 2000, 4000, 4000, 4000]);
    clock.advance(61_000);
    b.hit("k");
    expect(b.retryAfterMs("k")).toBe(0);
  });
});

describe("LoginThrottle", () => {
  it("keeps tracked keys bounded under a flood of random usernames and IPs", () => {
    const clock = createFixedClock(0);
    const t = new LoginThrottle(clock, 500);
    for (let i = 0; i < 5000; i++) t.admit(`10.${i % 250}.${Math.floor(i / 250)}.1`, `user${i}`);
    for (let i = 0; i < 5000; i++) t.succeed(`10.0.${i % 250}.1`, `user${i}`);
    const s = t.sizes;
    expect(s.ip).toBeLessThanOrEqual(500);
    expect(s.user).toBeLessThanOrEqual(500);
    expect(s.known).toBeLessThanOrEqual(500);
  });

  it("normalises IPv6 to /64 and unwraps IPv4-mapped addresses", () => {
    expect(ipKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(ipKey("2001:db8:1:2::1"));
    expect(ipKey("2001:db8:1:2::1")).not.toBe(ipKey("2001:db8:1:3::1"));
    expect(ipKey("::ffff:192.0.2.1")).toBe("192.0.2.1");
  });
});
