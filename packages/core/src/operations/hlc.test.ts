import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compareHlc, HlcSchema, MAX_COUNTER, receiveHlc, tickHlc, type Hlc } from "./hlc";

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
      ms: T + 10,
      counter: 5,
    });
  });

  it("stays ahead of a remote clock that is behind", () => {
    expect(receiveHlc({ ms: T + 10, counter: 3 }, { ms: T, counter: 9 }, T)).toEqual({
      ms: T + 10,
      counter: 4,
    });
  });

  it("passes both counters when all three clocks agree", () => {
    expect(receiveHlc({ ms: T, counter: 3 }, { ms: T, counter: 9 }, T)).toEqual({
      ms: T,
      counter: 10,
    });
  });

  it("follows the wall clock when it is ahead of both", () => {
    expect(receiveHlc({ ms: T, counter: 3 }, { ms: T + 1, counter: 9 }, T + 2)).toEqual({
      ms: T + 2,
      counter: 0,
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
  const clock: fc.Arbitrary<Hlc> = fc.record({
    ms: fc.oneof(fc.integer({ min: 0, max: 2 ** 48 }), fc.constant(T)),
    counter: fc.oneof(fc.integer({ min: 0, max: MAX_COUNTER }), fc.constant(MAX_COUNTER)),
  });
  const wall = fc.oneof(
    fc.integer({ min: 0, max: 2 ** 48 }),
    fc.constant(T),
    fc.double(), // includes NaN, ±Infinity, negatives, fractions
  );

  it("a tick is always later than the clock it came from, and valid", () => {
    fc.assert(
      fc.property(clock, wall, (c, now) => {
        const next = tickHlc(c, now);
        expect(compareHlc(next, c)).toBe(1);
        expect(HlcSchema.safeParse(next).success).toBe(true);
        if (Number.isSafeInteger(now) && now >= 0) expect(next.ms).toBeGreaterThanOrEqual(now);
      }),
    );
  });

  it("a receive is later than both clocks, and moves no further than it must", () => {
    fc.assert(
      fc.property(clock, clock, wall, (local, remote, now) => {
        const next = receiveHlc(local, remote, now);
        expect(compareHlc(next, local)).toBe(1);
        expect(compareHlc(next, remote)).toBe(1);
        expect(HlcSchema.safeParse(next).success).toBe(true);
        const physical = Number.isSafeInteger(now) && now > 0 ? now : 0;
        expect(next.ms).toBeLessThanOrEqual(Math.max(local.ms, remote.ms, physical) + 1);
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
