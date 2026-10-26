import { z } from "zod";
import { IdSchema, type Id } from "../record/scalars";

/**
 * Hybrid logical clock timestamps (Kulkarni et al., 2014) for the operation
 * log and the records' clock stamps: close to wall-clock time, so they read
 * as when something happened, but never repeating and never going backwards
 * on one device, and always later than anything that device has accepted from
 * another. That is what last-writer-wins needs when one person edits on a few
 * devices whose clocks disagree.
 *
 * A timestamp is the time in milliseconds plus a counter that orders events
 * within one millisecond. Two devices can produce the same timestamp; the
 * device id breaks the tie (`compareOperations`).
 *
 * All three functions are pure — the wall clock is a parameter — and total.
 * A fractional wall clock is floored; one that is not a time at all (NaN,
 * negative, past the year 9999) is ignored, which leaves the logical clock to
 * move forward on its own.
 */
export interface Hlc {
  /** Milliseconds since the Unix epoch: the larger of the wall clock and any clock accepted. */
  ms: number;
  /** Orders events that share `ms`. */
  counter: number;
}

/** 16 bits: 65,536 events in one millisecond before the clock moves to the next. */
export const MAX_COUNTER = 0xffff;

/**
 * The last millisecond of the year 9999, the end of four-digit ISO dates. A
 * clock is a real time or it is refused: one at the end of the safe-integer
 * range could never tick again.
 */
export const MAX_HLC_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

/**
 * How far ahead of this device's wall clock another device's clock may be
 * and still be accepted: one hour.
 *
 * A clock accepted from another device moves this one forward, for good — so
 * a remote clock a year fast would stamp every later local edit a year in
 * the future, and each would win every last-writer-wins conflict for that
 * year. Such a remote is **refused**, not clamped: clamping would accept the
 * operation under a stamp it never had. An hour is far wider than the error
 * of any device that sets its clock from the network, and narrow enough that
 * a stamp from the future can win a conflict for at most an hour.
 *
 * A refusal is not cured by setting a clock right. A device whose wall clock
 * once ran fast keeps its HLC where the fast clock took it — a logical clock
 * never goes back — so its changes stay ahead, and stay refused, until its
 * real time catches up. Recovering them (accepting on the user's
 * confirmation, or re-stamping them) is the sync layer's job (task M4).
 */
export const MAX_DRIFT_MS = 60 * 60 * 1000;

export const HlcSchema = z.strictObject({
  ms: z.int().min(0).max(MAX_HLC_MS),
  counter: z.int().min(0).max(MAX_COUNTER),
});

/**
 * −1, 0 or 1 as `a` is earlier than, the same as, or later than `b`. Anything
 * that is not a clock compares as the start of time, so the order stays total.
 */
export function compareHlc(a: Hlc, b: Hlc): -1 | 0 | 1 {
  const x = valid(a);
  const y = valid(b);
  if (x.ms !== y.ms) return x.ms < y.ms ? -1 : 1;
  if (x.counter !== y.counter) return x.counter < y.counter ? -1 : 1;
  return 0;
}

/**
 * A **clock stamp**: the clock of a change and the device that made it. Every
 * record that can change carries the stamp of its last change (`lastChange`),
 * which is what per-record last-writer-wins compares when two devices changed
 * the same record: the later stamp wins, and equal clocks fall to the device
 * id, so every device picks the same winner.
 */
export interface ClockStamp {
  hlc: Hlc;
  deviceId: Id;
}

export const ClockStampSchema = z.strictObject({ hlc: HlcSchema, deviceId: IdSchema });

/** −1, 0 or 1 as `a` is earlier than, the same as, or later than `b`: by clock, then device. */
export function compareStamps(a: ClockStamp, b: ClockStamp): -1 | 0 | 1 {
  const byClock = compareHlc(part(a, "hlc") as Hlc, part(b, "hlc") as Hlc);
  return byClock || compareText(part(a, "deviceId"), part(b, "deviceId"));
}

/**
 * By UTF-16 code unit, the same on every device (unlike `localeCompare`).
 * Anything that is not a string sorts first.
 */
export function compareText(a: unknown, b: unknown): -1 | 0 | 1 {
  const x = typeof a === "string" ? a : "";
  const y = typeof b === "string" ? b : "";
  return x < y ? -1 : x > y ? 1 : 0;
}

function part(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return (value as Record<string, unknown>)[key];
}

/** The clock after a local event (an edit made on this device) at wall time `nowMs`. */
export function tickHlc(clock: Hlc, nowMs: number): Hlc {
  const local = valid(clock);
  const ms = Math.max(local.ms, physical(nowMs));
  return ms === local.ms ? at(ms, local.counter + 1) : { ms, counter: 0 };
}

/**
 * The clock after accepting `remote` (another device's event) at wall time
 * `nowMs` — or a refusal when `remote` is more than `MAX_DRIFT_MS` ahead of
 * this device's wall clock (of its own clock, when the wall clock is not a
 * time). A refused remote leaves the local clock as it was.
 */
export function receiveHlc(
  clock: Hlc,
  remote: Hlc,
  nowMs: number,
): { ok: true; clock: Hlc } | { ok: false; reason: string } {
  const local = valid(clock);
  const wall = physical(nowMs);
  const reference = wall > 0 ? wall : local.ms;
  if (!isClock(remote) || remote.ms > reference + MAX_DRIFT_MS) {
    return {
      ok: false,
      reason:
        "This change is stamped more than an hour ahead of this device's clock: " +
        "the device that made it had a clock running fast. Setting that clock " +
        "right now does not bring its stamps back, so the change has to be " +
        "confirmed or re-stamped before it is applied.",
    };
  }
  const r: Hlc = remote;
  const ms = Math.max(local.ms, r.ms, wall);
  if (ms === local.ms && ms === r.ms) {
    return { ok: true, clock: at(ms, Math.max(local.counter, r.counter) + 1) };
  }
  if (ms === local.ms) return { ok: true, clock: at(ms, local.counter + 1) };
  if (ms === r.ms) return { ok: true, clock: at(ms, r.counter + 1) };
  return { ok: true, clock: { ms, counter: 0 } };
}

/** `{ ms, counter }`, carried into the next millisecond when the counter is spent. */
function at(ms: number, counter: number): Hlc {
  if (counter <= MAX_COUNTER) return { ms, counter };
  // At the last millisecond of the year 9999 there is nowhere to go; stay
  // there rather than produce a clock the schema refuses.
  return ms < MAX_HLC_MS ? { ms: ms + 1, counter: 0 } : { ms, counter: MAX_COUNTER };
}

/** The wall clock in whole milliseconds, or 0 when it is not a time. */
function physical(nowMs: number): number {
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) return 0;
  const ms = Math.floor(nowMs);
  return ms > 0 && ms <= MAX_HLC_MS ? ms : 0;
}

/**
 * Whether `value` is a clock `HlcSchema` allows. Written out rather than
 * parsed: `compareHlc` runs inside sorts of whole operation logs.
 */
function isClock(value: unknown): value is Hlc {
  if (typeof value !== "object" || value === null) return false;
  const { ms, counter } = value as Record<string, unknown>;
  return (
    Number.isInteger(ms) &&
    Number.isInteger(counter) &&
    (ms as number) >= 0 &&
    (ms as number) <= MAX_HLC_MS &&
    (counter as number) >= 0 &&
    (counter as number) <= MAX_COUNTER
  );
}

/** A clock as given when it is one, else the start of time. */
function valid(clock: unknown): Hlc {
  return isClock(clock) ? clock : { ms: 0, counter: 0 };
}
