import { describe, expect, it } from "vitest";
import { CLASSIC } from "@inevoice/document";
import { RenderClient, type WorkerLike } from "./client";
import type { FromRender, ToRender } from "./protocol";

/** A worker that answers each render after `answer` is called, reporting `memory` MB. */
class FakeWorker implements WorkerLike {
  onmessage: ((e: MessageEvent<FromRender>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  readonly sent: ToRender[] = [];
  terminated = false;
  memory = 50;
  postMessage(message: unknown): void {
    const m = message as ToRender;
    this.sent.push(m);
    if (m.type === "init") queueMicrotask(() => this.emit({ type: "ready", timings: {} }));
  }
  terminate(): void {
    this.terminated = true;
  }
  renders(): Array<Extract<ToRender, { type: "render" }>> {
    return this.sent.filter((m): m is Extract<ToRender, { type: "render" }> => m.type === "render");
  }
  answer(seq: number): void {
    this.emit({
      type: "rendered",
      seq,
      svg: "<svg/>",
      diff: true,
      fields: [],
      pages: [],
      warnings: [],
      timings: { compile: 1, load: 0, svg: 0, query: 0, artifactBytes: 0, wasmMB: this.memory },
    });
  }
  emit(m: FromRender): void {
    this.onmessage?.({ data: m } as MessageEvent<FromRender>);
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const req = (title: string) => ({ docKey: "d", design: CLASSIC, data: { title } as never });

describe("RenderClient", () => {
  it("renders only the newest request once the one in flight returns", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [] });
    await client.ready;
    client.render(req("a"));
    client.render(req("b"));
    client.render(req("c"));
    await tick();
    const w = workers[0]!;
    expect(w.renders().map((r) => JSON.parse(r.data).title)).toEqual(["a"]);
    w.answer(w.renders()[0]!.seq);
    await tick();
    expect(w.renders().map((r) => JSON.parse(r.data).title)).toEqual(["a", "c"]);
  });

  it("starts a fresh worker past the hard memory limit, and renders whole on it", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [], hardLimitMB: 100 });
    await client.ready;
    client.render(req("a"));
    await tick();
    workers[0]!.memory = 150;
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.sent[0]!.type).toBe("init");
    expect(workers[1]!.renders()).toEqual([expect.objectContaining({ full: true })]);
  });

  it("times an edit sent while a recycled worker starts from the edit, not from the recycle", async () => {
    // Found live in the bench (2026-11-15): the whole re-render a recycle
    // queues was stamped with the recycle's time, and the next edit merged
    // into it kept that older stamp, so the result looked older than the
    // edit it showed — edit → pixels could never be measured past a recycle.
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [], hardLimitMB: 100 });
    await client.ready;
    const seen: number[] = [];
    client.onRendered((r) => seen.push(r.editedAt));
    client.render(req("a"), 1);
    await tick();
    workers[0]!.memory = 150;
    workers[0]!.answer(workers[0]!.renders()[0]!.seq); // recycles
    client.render(req("b"), 1_000_000);
    await tick();
    const w = workers[1]!;
    const renders = w.renders();
    expect(renders.map((r) => [JSON.parse(r.data).title, r.full])).toEqual([["b", true]]);
    w.answer(renders[0]!.seq);
    await tick();
    expect(seen).toEqual([1, 1_000_000]);
  });

  it("past the soft limit, waits for the page to be idle before recycling", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), {
      fonts: [],
      softLimitMB: 100,
      idleMs: 20,
    });
    await client.ready;
    client.render(req("a"));
    await tick();
    workers[0]!.memory = 150;
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    expect(workers).toHaveLength(1); // not while the user may still be typing
    await new Promise((r) => setTimeout(r, 40));
    expect(workers).toHaveLength(2);
    await tick();
    expect(workers[1]!.renders()).toEqual([expect.objectContaining({ full: true })]);
  });

  it("keeps rendering when a listener throws, and tags each result with its document", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [] });
    await client.ready;
    const seen: string[] = [];
    client.onRendered(() => {
      throw new Error("a page that could not show it");
    });
    client.onRendered((r) => seen.push(r.docKey));
    const thrown: unknown[] = [];
    const realSetTimeout = globalThis.setTimeout;
    // The listener's error is rethrown on its own task; catch it there.
    globalThis.setTimeout = ((f: () => void) => realSetTimeout(() => {
      try {
        f();
      } catch (err) {
        thrown.push(err);
      }
    }, 0)) as typeof setTimeout;
    try {
      client.render(req("a"));
      await tick();
      client.render(req("b"));
      const w = workers[0]!;
      w.answer(w.renders()[0]!.seq);
      await tick();
      expect(w.renders().map((r) => JSON.parse(r.data).title)).toEqual(["a", "b"]);
      w.answer(w.renders()[1]!.seq);
      await tick();
      expect(seen).toEqual(["d", "d"]);
      expect(thrown).toHaveLength(2);
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });

  it("renders the last request whole after resync()", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [] });
    await client.ready;
    client.render(req("a"));
    await tick();
    const w = workers[0]!;
    w.answer(w.renders()[0]!.seq);
    await tick();
    client.resync();
    await tick();
    expect(w.renders()).toHaveLength(2);
    expect(w.renders()[1]).toEqual(expect.objectContaining({ full: true }));
    expect(JSON.parse(w.renders()[1]!.data).title).toBe("a");
  });

  it("fails an export, rather than leaving it waiting, when the worker stops", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [] });
    await client.ready;
    const files = client.files({
      source: { kind: "issued", sent: new Uint8Array([1]) },
      annexes: [],
      language: "en",
      mode: "merged",
      baseName: "x",
    });
    await tick();
    workers[0]!.onerror?.({ message: "boom" } as ErrorEvent);
    await expect(files).rejects.toThrow(/stopped: boom/);
  });
});
