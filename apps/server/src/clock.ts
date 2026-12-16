/** Injectable time source (UTC milliseconds). Production uses `systemClock`; tests use `createFixedClock`. */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export interface MutableClock extends Clock {
  set(ms: number): void;
  advance(ms: number): void;
}

export function createFixedClock(startMs: number): MutableClock {
  let t = startMs;
  return {
    now: () => t,
    set: (ms) => {
      t = ms;
    },
    advance: (ms) => {
      t += ms;
    },
  };
}
