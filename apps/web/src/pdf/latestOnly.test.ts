import { describe, expect, it } from "vitest";
import { latestOnly } from "./latestOnly";

/** A task whose calls are finished by hand, so the interleaving is the test's to choose. */
function manualTask() {
  const calls: Array<{ input: string; finish: (out: string) => void; fail: (err: Error) => void }> = [];
  const task = (input: string) =>
    new Promise<string>((finish, fail) => {
      calls.push({ input, finish, fail });
    });
  return { calls, task };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("latestOnly", () => {
  it("runs a lone call straight away and returns its result", async () => {
    const { calls, task } = manualTask();
    const run = latestOnly(task);
    const result = run("a");
    expect(calls.map((c) => c.input)).toEqual(["a"]);
    calls[0]!.finish("A");
    expect(await result).toBe("A");
  });

  it("never runs two at once, and skips everything but the newest that waited", async () => {
    const { calls, task } = manualTask();
    const run = latestOnly(task);

    const a = run("a");
    const b = run("b");
    const c = run("c");
    const d = run("d");
    expect(calls.map((x) => x.input)).toEqual(["a"]);

    // b and c were replaced while waiting: they never ran.
    expect(await b).toBeUndefined();
    expect(await c).toBeUndefined();

    calls[0]!.finish("A");
    expect(await a).toBe("A");
    await tick();
    expect(calls.map((x) => x.input)).toEqual(["a", "d"]);

    calls[1]!.finish("D");
    expect(await d).toBe("D");
  });

  it("starts fresh once it has gone idle", async () => {
    const { calls, task } = manualTask();
    const run = latestOnly(task);

    const a = run("a");
    calls[0]!.finish("A");
    await a;
    await tick();

    const b = run("b");
    expect(calls.map((x) => x.input)).toEqual(["a", "b"]);
    calls[1]!.finish("B");
    expect(await b).toBe("B");
  });

  it("rejects the failing call only, and carries on with the next", async () => {
    const { calls, task } = manualTask();
    const run = latestOnly(task);

    const a = run("a");
    const b = run("b");
    calls[0]!.fail(new Error("renderer crashed"));
    await expect(a).rejects.toThrow("renderer crashed");
    await tick();

    expect(calls.map((x) => x.input)).toEqual(["a", "b"]);
    calls[1]!.finish("B");
    expect(await b).toBe("B");
  });

  it("survives a task that throws instead of rejecting", async () => {
    let calls = 0;
    const run = latestOnly(async (input: string) => input.toUpperCase());
    const throwing = latestOnly((input: string): Promise<string> => {
      calls++;
      if (input === "bad") throw new Error("thrown, not rejected");
      return Promise.resolve(input.toUpperCase());
    });

    await expect(throwing("bad")).rejects.toThrow("thrown, not rejected");
    expect(await throwing("ok")).toBe("OK");
    expect(calls).toBe(2);
    expect(await run("x")).toBe("X");
  });
});
