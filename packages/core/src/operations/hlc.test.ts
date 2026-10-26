import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ClockStampSchema,
  compareHlc,
  compareStamps,
  HlcSchema,
  MAX_COUNTER,
  MAX_DRIFT_MS,
  MAX_HLC_MS,
  receiveHlc,
  tickHlc,
  type Hlc,
} from "./hlc";

const T = 1_761_382_800_000; // 2025-10-25T09:00:00Z, in ms

describe("tickHlc — a local event", () => {
  it("follows the wall clock when it moves forward", () => {
    expect(tickHlc({ ms: T, counter: 7 }, T + 5)).toEqual({ ms: T + 5, counter: 0 });
  });

  it("counts within the same millisecond", () => {
    expect(tickHlc({ ms: T, counter: 7 }, T)).toEqual({ ms: T, counter: 8 });
  });

  it("keeps moving forward when the wall clock goes back", () => {
    // The user fixes their clock, or NTP steps it: logical time never repeats.
    expect(tickHlc({ ms: T, counter: 7 }, T - 60_000)).toEqual({ ms: T, counter: 8 });
  });

  it("moves to the next millisecond rather than overflow its counter", () => {
    expect(tickHlc({ ms: T, counter: MAX_COUNTER }, T)).toEqual({ ms: T + 1, counter: 0 });
  });

  it("ignores a wall clock that is not a time", () => {
    for (const now of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5e300]) {
      const next = tickHlc({ ms: T, counter: 0 }, now);
      expect(compareHlc(next, { ms: T, counter: 0 }), String(now)).toBe(1);
      expect(HlcSchema.safeParse(next).success, String(now)).toBe(true);
    }
  });
});

describe("receiveHlc — an event from another device", () => {
  it("jumps ahead of a remote clock that is ahead", () => {
    expect(receiveHlc({ ms: T, counter: 3 }, { ms: T + 10, counter: 4 }, T)).toEqual({
      ok: true,
      clock: { ms: T + 10, counter: 5 },
    });
  });

  it("stays ahead of a remote clock that is behind", () => {
    expect(receiveHlc({ ms: T + 10, counter: 3 }, { ms: T, counter: 9 }, T)).toEqual({
      ok: true,
      clock: { ms: T + 10, counter: 4 },
    });
  });

  it("passes both counters when all three clocks agree", () => {
    expect(receiveHlc({ ms: T, counter: 3 }, { ms: T, counter: 9 }, T)).toEqual({
      ok: true,
      clock: { ms: T, counter: 10 },
    });
  });

  it("follows the wall clock when it is ahead of both", () => {
    expect(receiveHlc({ ms: T, counter: 3 }, { ms: T + 1, counter: 9 }, T + 2)).toEqual({
      ok: true,
      clock: { ms: T + 2, counter: 0 },
    });
  });
});

describe("compareHlc", () => {
  it("orders by time, then counter", () => {
    expect(compareHlc({ ms: T, counter: 9 }, { ms: T + 1, counter: 0 })).toBe(-1);
    expect(compareHlc({ ms: T, counter: 2 }, { ms: T, counter: 1 })).toBe(1);
    expect(compareHlc({ ms: T, counter: 2 }, { ms: T, counter: 2 })).toBe(0);
  });
});

describe("compareStamps (R10)", () => {
  it("orders clock stamps by clock, then device: last writer wins the same everywhere", () => {
    const at = (ms: number, counter: number, deviceId: string) => ({
      hlc: { ms, counter },
      deviceId,
    });
    expect(compareStamps(at(T, 0, "b"), at(T, 1, "a"))).toBe(-1);
    expect(compareStamps(at(T, 1, "a"), at(T, 1, "b"))).toBe(-1);
    expect(compareStamps(at(T, 1, "b"), at(T, 1, "b"))).toBe(0);
    expect(ClockStampSchema.safeParse(at(T, 1, "dev-a")).success).toBe(true);
    expect(ClockStampSchema.safeParse(at(T, 1, "__proto__")).success).toBe(false);
  });
});

describe("HlcSchema", () => {
  it("takes non-negative integers, the counter within 16 bits", () => {
    expect(HlcSchema.safeParse({ ms: T, counter: MAX_COUNTER }).success).toBe(true);
    for (const bad of [
      { ms: -1, counter: 0 },
      { ms: T, counter: MAX_COUNTER + 1 },
      { ms: 1.5, counter: 0 },
      { ms: T, counter: 0, device: "x" },
    ]) {
      expect(HlcSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("properties", () => {
  // Clocks anywhere in range, including the last millisecond of the year
  // 9999 and a spent counter; wall clocks that are times, fractions, or not
  // times at all.
  const clock: fc.Arbitrary<Hlc> = fc.record({
    ms: fc.oneof(
      fc.integer({ min: 0, max: MAX_HLC_MS }),
      fc.constant(T),
      fc.integer({ min: MAX_HLC_MS - 3, max: MAX_HLC_MS }),
    ),
    counter: fc.oneof(fc.integer({ min: 0, max: MAX_COUNTER }), fc.constant(MAX_COUNTER)),
  });
  const wall = fc.oneof(
    fc.integer({ min: 0, max: MAX_HLC_MS }),
    fc.constant(T),
    fc.double(), // NaN, ±Infinity, negatives, fractions, huge
  );
  const physical = (now: number) =>
    Number.isFinite(now) && Math.floor(now) > 0 && Math.floor(now) <= MAX_HLC_MS
      ? Math.floor(now)
      : 0;
  // The one clock with no later one: the last millisecond, counter spent.
  const isLast = (c: Hlc) => c.ms === MAX_HLC_MS && c.counter === MAX_COUNTER;

  it("a tick is valid and later than the clock it came from, and follows the wall clock", () => {
    fc.assert(
      fc.property(clock, wall, (c, now) => {
        const next = tickHlc(c, now);
        expect(HlcSchema.safeParse(next).success).toBe(true);
        expect(compareHlc(next, c)).toBe(isLast(c) ? 0 : 1);
        expect(next.ms).toBeGreaterThanOrEqual(physical(now));
      }),
    );
  });

  it("a receive within the drift is valid, later than both, and no further than it must", () => {
    // A remote generated around this device's wall clock, on both sides of the bound.
    const scenario = fc
      .record({ local: clock, now: fc.integer({ min: 1, max: MAX_HLC_MS - MAX_DRIFT_MS - 1 }) })
      .chain(({ local, now }) =>
        fc.record({
          local: fc.constant(local),
          now: fc.constant(now),
          remote: fc.record({
            ms: fc.oneof(
              fc.integer({ min: 0, max: now + MAX_DRIFT_MS }),
              fc.constantFrom(now + MAX_DRIFT_MS, now + MAX_DRIFT_MS + 1),
              fc.integer({ min: now + MAX_DRIFT_MS + 1, max: MAX_HLC_MS }),
            ),
            counter: fc.integer({ min: 0, max: MAX_COUNTER }),
          }),
        }),
      );
    fc.assert(
      fc.property(scenario, ({ local, now, remote }) => {
        const r = receiveHlc(local, remote, now);
        if (remote.ms > now + MAX_DRIFT_MS) {
          expect(r.ok).toBe(false);
          return;
        }
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(HlcSchema.safeParse(r.clock).success).toBe(true);
        expect(compareHlc(r.clock, local)).toBe(isLast(local) ? 0 : 1);
        expect(compareHlc(r.clock, remote)).toBe(isLast(remote) ? 0 : 1);
        expect(r.clock.ms).toBeLessThanOrEqual(Math.max(local.ms, remote.ms, now) + 1);
      }),
    );
  });

  it("never lets a remote move the clock more than the drift past the wall clock", () => {
    fc.assert(
      fc.property(clock, clock, fc.integer({ min: 1, max: MAX_HLC_MS }), (local, remote, now) => {
        const r = receiveHlc(local, remote, now);
        const furthest = Math.max(local.ms, now + MAX_DRIFT_MS) + 1;
        if (r.ok) expect(r.clock.ms).toBeLessThanOrEqual(furthest);
      }),
    );
  });

  it("orders any set of clocks consistently", () => {
    fc.assert(
      fc.property(clock, clock, clock, (a, b, c) => {
        expect(compareHlc(a, b) + compareHlc(b, a)).toBe(0);
        if (compareHlc(a, b) <= 0 && compareHlc(b, c) <= 0) {
          expect(compareHlc(a, c)).toBeLessThanOrEqual(0);
        }
      }),
    );
  });
});

describe("the clock cannot stop or be pulled away (R6)", () => {
  const now = Date.UTC(2026, 9, 25);
  const hour = 60 * 60 * 1000;

  it("refuses a clock past the year 9999", () => {
    expect(HlcSchema.safeParse({ ms: MAX_HLC_MS, counter: 0 }).success).toBe(true);
    expect(HlcSchema.safeParse({ ms: MAX_HLC_MS + 1, counter: 0 }).success).toBe(false);
    const endOfSafe = { ms: Number.MAX_SAFE_INTEGER, counter: MAX_COUNTER };
    expect(HlcSchema.safeParse(endOfSafe).success).toBe(false);
  });

  it("refuses a remote clock more than the allowed drift ahead, and keeps its own", () => {
    const local = { ms: now, counter: 0 };
    const yearAhead = receiveHlc(local, { ms: now + 365 * 24 * hour, counter: 0 }, now);
    expect(yearAhead.ok).toBe(false);
    // Nothing moved: a minute later, local time reads a minute later.
    expect(tickHlc(local, now + 60_000)).toEqual({ ms: now + 60_000, counter: 0 });
    const endOfTime = receiveHlc(local, { ms: Number.MAX_SAFE_INTEGER, counter: MAX_COUNTER }, now);
    expect(endOfTime.ok).toBe(false);
  });

  it("says what a refusal means: fixing the fast clock now does not bring its stamps back (S4)", () => {
    // Device B ran a year fast, edited, then had its clock set right: its HLC
    // stays a year ahead, so A keeps refusing B's changes whatever the clocks
    // now say. The reason must not promise that setting a clock right helps.
    let b = tickHlc({ ms: now - 1000, counter: 0 }, now + 365 * 24 * hour);
    b = tickHlc(b, now + 60_000);
    const r = receiveHlc({ ms: now, counter: 0 }, b, now + 30 * 24 * hour);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).not.toMatch(/one of the two clocks is wrong/);
    expect(r.reason).toMatch(/more than an hour ahead/);
    expect(r.reason).toMatch(/does not bring/);
  });

  it("accepts a remote clock exactly at the allowed drift", () => {
    const r = receiveHlc({ ms: now, counter: 0 }, { ms: now + MAX_DRIFT_MS, counter: 3 }, now);
    expect(r).toEqual({ ok: true, clock: { ms: now + MAX_DRIFT_MS, counter: 4 } });
    const pastDrift = { ms: now + MAX_DRIFT_MS + 1, counter: 0 };
    expect(receiveHlc({ ms: now, counter: 0 }, pastDrift, now).ok).toBe(false);
  });

  it("floors a fractional wall clock instead of ignoring it", () => {
    // performance.timeOrigin + performance.now() is fractional.
    expect(tickHlc({ ms: 0, counter: 0 }, 1_761_382_800_000.25)).toEqual({
      ms: 1_761_382_800_000,
      counter: 0,
    });
  });
});
