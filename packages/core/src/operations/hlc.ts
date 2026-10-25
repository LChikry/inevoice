import { z } from "zod";

/**
 * Hybrid logical clock timestamps (Kulkarni et al., 2014) for the operation
 * log: close to wall-clock time, so they read as when something happened, but
 * never repeating and never going backwards on one device, and always later
 * than anything that device has seen from another. That is what
 * last-writer-wins needs when one person edits on a few devices whose clocks
 * disagree.
 *
 * A timestamp is the time in milliseconds plus a counter that orders events
 * within one millisecond. Two devices can produce the same timestamp; the
 * operation's device id breaks the tie (`compareOperations`).
 *
 * All three functions are pure — the wall clock is a parameter — and total:
 * a wall clock that is not a time (NaN, negative, a fraction) is read as 0,
 * which leaves the logical clock to move forward on its own.
 */
export interface Hlc {
  /** Milliseconds since the Unix epoch: the larger of the wall clock and any clock seen. */
  ms: number;
  /** Orders events that share `ms`. */
  counter: number;
}

/** 16 bits: 65,536 events in one millisecond before the clock moves to the next. */
export const MAX_COUNTER = 0xffff;

export const HlcSchema = z.strictObject({
  ms: z.int().min(0),
  counter: z.int().min(0).max(MAX_COUNTER),
});

/** −1, 0 or 1 as `a` is earlier than, the same as, or later than `b`. */
export function compareHlc(a: Hlc, b: Hlc): -1 | 0 | 1 {
  if (a.ms !== b.ms) return a.ms < b.ms ? -1 : 1;
  if (a.counter !== b.counter) return a.counter < b.counter ? -1 : 1;
  return 0;
}

/** The clock after a local event (an edit made on this device) at wall time `nowMs`. */
export function tickHlc(clock: Hlc, nowMs: number): Hlc {
  const ms = Math.max(clock.ms, physical(nowMs));
  return ms === clock.ms ? at(ms, clock.counter + 1) : { ms, counter: 0 };
}

/** The clock after receiving `remote` (another device's event) at wall time `nowMs`. */
export function receiveHlc(clock: Hlc, remote: Hlc, nowMs: number): Hlc {
  const ms = Math.max(clock.ms, remote.ms, physical(nowMs));
  if (ms === clock.ms && ms === remote.ms) {
    return at(ms, Math.max(clock.counter, remote.counter) + 1);
  }
  if (ms === clock.ms) return at(ms, clock.counter + 1);
  if (ms === remote.ms) return at(ms, remote.counter + 1);
  return { ms, counter: 0 };
}

/** `{ ms, counter }`, carried into the next millisecond when the counter is spent. */
function at(ms: number, counter: number): Hlc {
  if (counter <= MAX_COUNTER) return { ms, counter };
  // Past the largest safe millisecond (the year 287,396) there is nowhere to
  // go; stay at the last timestamp rather than produce an invalid one.
  return ms < Number.MAX_SAFE_INTEGER ? { ms: ms + 1, counter: 0 } : { ms, counter: MAX_COUNTER };
}

function physical(nowMs: number): number {
  return Number.isSafeInteger(nowMs) && nowMs > 0 ? nowMs : 0;
}
