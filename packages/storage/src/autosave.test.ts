import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosaver } from "./autosave";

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
