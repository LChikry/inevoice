import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosaver, type SaveState } from "./autosave";

describe("createAutosaver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("debounces: only the last value within the window is saved", async () => {
    const saved: number[] = [];
    const saver = createAutosaver<number>(async (v) => {
      saved.push(v);
    }, 500);

    saver.schedule(1);
    vi.advanceTimersByTime(300);
    saver.schedule(2);
    vi.advanceTimersByTime(499);
    expect(saved).toEqual([]);
    vi.advanceTimersByTime(1);
    await vi.runAllTimersAsync();
    expect(saved).toEqual([2]);
  });

  it("flush persists a pending value immediately", async () => {
    const saved: string[] = [];
    const saver = createAutosaver<string>(async (v) => {
      saved.push(v);
    }, 500);

    saver.schedule("draft");
    await saver.flush();
    expect(saved).toEqual(["draft"]);

    // nothing pending afterwards — timer must not fire a second save
    await vi.runAllTimersAsync();
    expect(saved).toEqual(["draft"]);
  });

  it("cancel drops the pending value", async () => {
    const saved: string[] = [];
    const saver = createAutosaver<string>(async (v) => {
      saved.push(v);
    }, 500);

    saver.schedule("junk");
    saver.cancel();
    await vi.runAllTimersAsync();
    await saver.flush();
    expect(saved).toEqual([]);
  });
});

describe("createAutosaver — a failed save must not stop the next one (F1)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps saving after a failure, with retries disabled", async () => {
    // The original probe: `inFlight = inFlight.then(...)` kept a rejected
    // promise forever, so every later save chained off it and never ran —
    // silent, unbounded data loss with no error anywhere.
    const seen: number[] = [];
    const saver = createAutosaver<number>(
      async (v) => {
        seen.push(v);
        if (v === 1) throw new Error("disk on fire");
      },
      500,
      [],
    );

    for (const v of [1, 2, 3]) {
      saver.schedule(v);
      await vi.runAllTimersAsync();
    }
    expect(seen).toEqual([1, 2, 3]);
  });

  it("keeps saving after a failure with the default retry policy", async () => {
    const succeeded: number[] = [];
    const saver = createAutosaver<number>(async (v) => {
      if (v === 1) throw new Error("disk on fire");
      succeeded.push(v);
    }, 500);

    saver.schedule(1);
    await vi.runAllTimersAsync();
    saver.schedule(2);
    await vi.runAllTimersAsync();
    expect(succeeded).toEqual([2]);
    expect(saver.getState().status).toBe("idle");
  });

  it("never rejects out of flush, so a pagehide handler cannot go unhandled", async () => {
    const saver = createAutosaver<number>(
      async () => {
        throw new Error("nope");
      },
      500,
      [],
    );
    saver.schedule(1);
    await expect(saver.flush()).resolves.toBeUndefined();
    expect(saver.getState().status).toBe("error");
  });
});

describe("createAutosaver — retries with backoff", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("retries a transient failure and recovers", async () => {
    let attempts = 0;
    const saver = createAutosaver<string>(
      async () => {
        attempts++;
        if (attempts < 3) throw new Error("flaky");
      },
      500,
      [1000, 3000],
    );

    saver.schedule("v");
    await vi.runAllTimersAsync();
    expect(attempts).toBe(3);
    expect(saver.getState().status).toBe("idle");
  });

  it("waits the backoff between attempts", async () => {
    let attempts = 0;
    const saver = createAutosaver<string>(
      async () => {
        attempts++;
        throw new Error("always");
      },
      500,
      [1000, 3000],
    );

    saver.schedule("v");
    await vi.advanceTimersByTimeAsync(500);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(attempts).toBe(3);
  });

  it("gives up after the last retry and reports the error", async () => {
    const saver = createAutosaver<string>(
      async () => {
        throw new Error("permanent");
      },
      500,
      [1000, 3000],
    );

    saver.schedule("v");
    await vi.runAllTimersAsync();
    const state = saver.getState();
    expect(state.status).toBe("error");
    expect(state.error?.message).toBe("permanent");
  });

  it("abandons a stale value when a newer one arrives during the backoff", async () => {
    const seen: string[] = [];
    let failFirst = true;
    const saver = createAutosaver<string>(
      async (v) => {
        seen.push(v);
        if (failFirst) {
          failFirst = false;
          throw new Error("flaky");
        }
      },
      500,
      [1000, 3000],
    );

    saver.schedule("old");
    await vi.advanceTimersByTimeAsync(500);
    expect(seen).toEqual(["old"]);

    saver.schedule("new");
    await vi.runAllTimersAsync();
    // "old" is never retried — the newer value supersedes it.
    expect(seen).toEqual(["old", "new"]);
    expect(saver.getState().status).toBe("idle");
  });
});

describe("createAutosaver — observable status", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("starts idle and reports unsaved work from the moment it is scheduled", async () => {
    const saver = createAutosaver<number>(async () => {}, 500);
    expect(saver.getState().status).toBe("idle");

    // Still inside the debounce window: the edit is not on disk yet, so the
    // editor must not call this "saved".
    saver.schedule(1);
    expect(saver.getState().status).toBe("saving");

    await vi.runAllTimersAsync();
    expect(saver.getState().status).toBe("idle");
  });

  it("notifies subscribers of each transition and clears a stale error", async () => {
    let fail = true;
    const saver = createAutosaver<number>(
      async () => {
        if (fail) throw new Error("boom");
      },
      500,
      [],
    );

    const seen: SaveState["status"][] = [];
    const unsubscribe = saver.subscribe((s) => seen.push(s.status));

    saver.schedule(1);
    await vi.runAllTimersAsync();
    expect(seen).toEqual(["saving", "error"]);
    expect(saver.getState().error).toBeDefined();

    fail = false;
    saver.schedule(2);
    await vi.runAllTimersAsync();
    expect(seen).toEqual(["saving", "error", "saving", "idle"]);
    expect(saver.getState().error).toBeUndefined();

    unsubscribe();
    saver.schedule(3);
    await vi.runAllTimersAsync();
    expect(seen).toHaveLength(4);
  });
});
