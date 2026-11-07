import { describe, expect, it } from "vitest";
import { createErrorSink, DEDUP_MS, KEPT } from "./errors";

function sink() {
  const clock = { now: 1_000_000 };
  const logged: string[] = [];
  const s = createErrorSink({ now: () => clock.now, log: (context, e) => logged.push(`${context}: ${e instanceof Error ? e.message : String(e)}`) });
  return { s, clock, logged };
}

describe("the error sink", () => {
  it("counts the same error from the same place, instead of logging and showing it again", () => {
    const { s, clock, logged } = sink();
    s.report(new Error("boom"), "page");
    clock.now += 1000;
    const again = s.report(new Error("boom"), "page");
    expect(again.count).toBe(2);
    expect(s.list()).toHaveLength(1);
    expect(logged).toEqual(["page: boom"]);
  });

  it("reports it anew once the window has passed, and keeps errors from other places apart", () => {
    const { s, clock, logged } = sink();
    s.report(new Error("boom"), "page");
    s.report(new Error("boom"), "toolbar");
    clock.now += DEDUP_MS + 1;
    s.report(new Error("boom"), "page");
    expect(s.list().map((r) => `${r.context} ×${r.count}`)).toEqual(["page ×1", "toolbar ×1", "page ×1"]);
    expect(logged).toHaveLength(3);
  });

  it("keeps the newest few, details to copy included, and lets one be dismissed", () => {
    const { s, clock } = sink();
    for (let i = 0; i < KEPT + 5; i++) {
      s.report(new Error(`e${i}`), "x");
      clock.now += 1;
    }
    expect(s.list()).toHaveLength(KEPT);
    expect(s.list()[0]!.message).toBe(`e${KEPT + 4}`);
    expect(s.list()[0]!.details).toMatch(/^x — \d{4}-\d\d-\d\dT.*\n.*e24/s);
    s.dismiss(s.list()[0]!.id);
    expect(s.list()[0]!.message).toBe(`e${KEPT + 3}`);
  });

  it("never throws on whatever is thrown — strings, plain objects, cycles, nothing", () => {
    const { s } = sink();
    const cycle: Record<string, unknown> = {};
    cycle["self"] = cycle;
    for (const thrown of ["text", { code: 5 }, cycle, undefined, null, 42]) {
      expect(() => s.report(thrown, "uncaught")).not.toThrow();
    }
    expect(s.list().map((r) => r.message)).toContain("text");
  });

  it("tells its listeners of each change", () => {
    const { s } = sink();
    let heard = 0;
    const off = s.subscribe(() => heard++);
    s.report(new Error("a"), "x");
    s.report(new Error("a"), "x");
    s.dismiss(s.list()[0]!.id);
    off();
    s.report(new Error("b"), "x");
    expect(heard).toBe(3);
  });
});
