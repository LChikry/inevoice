import { describe, expect, it } from "vitest";
import { CLASSIC } from "@inevoice/document";
import { RenderClient, type WorkerLike } from "./client";
import { ToRenderSchema, type FromRender, type ToRender } from "./protocol";

/** A worker that answers each render after `answer` is called, reporting `memory` MB. */
class FakeWorker implements WorkerLike {
  onmessage: ((e: MessageEvent<FromRender>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  readonly sent: ToRender[] = [];
  terminated = false;
  memory = 50;
  /** Characters this worker's fonts lack, reported with every render. */
  missing: string[] = [];
  /** Optional font URLs this worker cannot fetch. */
  unreachable: string[] = [];
  postMessage(message: unknown): void {
    // Parsed as the real worker parses it: a message it would refuse fails the test
    // (a key too many in `init` once passed here and stopped the renderer in the app).
    const m: ToRender = ToRenderSchema.parse(message);
    this.sent.push(m);
    if (m.type === "init") {
      const failedFonts = m.optionalFonts.map((f) => f.url).filter((u) => this.unreachable.includes(u));
      queueMicrotask(() => this.emit({ type: "ready", timings: {}, failedFonts }));
    }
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
      missing: this.missing,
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

  const optionalFonts = {
    jp: { url: "/jp.otf", family: "Noto Sans JP" },
    sc: { url: "/sc.otf", family: "Noto Sans SC" },
  };

  it("loads the font a document's characters need: a fresh worker with it, the request rendered whole", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: ["/inter.ttf"], optionalFonts });
    await client.ready;
    const seen: Array<{ warnings: string[]; loadingFonts: boolean }> = [];
    client.onRendered((r) => seen.push({ warnings: r.warnings, loadingFonts: r.loadingFonts }));
    client.render({ ...req("日本語"), han: "jp" });
    await tick();
    workers[0]!.missing = ["日", "本", "語"];
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    // No warning while the font is on its way.
    expect(seen).toEqual([{ warnings: [], loadingFonts: true }]);
    expect(workers[0]!.terminated).toBe(true);
    expect(workers[1]!.sent[0]).toEqual({ type: "init", fonts: ["/inter.ttf"], optionalFonts: [optionalFonts.jp] });
    expect(workers[1]!.renders()).toEqual([expect.objectContaining({ full: true })]);
    workers[1]!.answer(workers[1]!.renders()[0]!.seq);
    await tick();
    expect(seen[1]).toEqual({ warnings: [], loadingFonts: false });
    expect(workers).toHaveLength(2);
  });

  it("starts a worker with the app's own on-demand fonts (the default), in a message the worker accepts", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [] });
    await client.ready;
    client.render({ ...req("한글"), han: "jp" });
    await tick();
    workers[0]!.missing = ["한", "글"];
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    const init = workers[1]!.sent[0]!;
    expect(init.type === "init" && init.optionalFonts.map((f) => f.family)).toEqual(["Noto Sans KR"]);
  });

  it("says which characters no font has, once no font is left to load", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [], optionalFonts });
    await client.ready;
    const seen: string[][] = [];
    client.onRendered((r) => seen.push(r.warnings));
    client.render(req("🍵"));
    await tick();
    workers[0]!.missing = ["🍵"];
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    expect(workers).toHaveLength(1);
    expect(seen).toEqual([["No font in Inevoice can print “🍵”"]]);
  });

  it("starts without a font it cannot fetch, does not ask again, and says what to do", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(
      () => {
        const w = new FakeWorker();
        w.unreachable = ["/jp.otf", "/sc.otf"];
        w.missing = ["日"];
        return (workers[workers.length] = w);
      },
      { fonts: [], optionalFonts },
    );
    await client.ready;
    const seen: Array<{ warnings: string[]; loadingFonts: boolean }> = [];
    client.onRendered((r) => seen.push({ warnings: r.warnings, loadingFonts: r.loadingFonts }));
    client.render({ ...req("日"), han: "jp" });
    for (let i = 0; i < 6; i++) {
      await tick();
      const w = workers[workers.length - 1]!;
      const last = w.renders()[w.renders().length - 1];
      if (last) w.answer(last.seq);
    }
    await tick();
    // jp, then sc: each tried once, then no more workers.
    expect(workers).toHaveLength(3);
    expect(workers[2]!.sent[0]).toEqual({ type: "init", fonts: [], optionalFonts: [optionalFonts.sc] });
    const final = seen[seen.length - 1]!;
    expect(final.loadingFonts).toBe(false);
    expect(final.warnings).toHaveLength(1);
    expect(final.warnings[0]).toMatch(/cannot be printed yet: “日”.*connect to the internet/);
  });

  it("past the soft limit, warms a spare worker with the last request, showing its render to no one", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [], softLimitMB: 100, idleMs: 1000 });
    await client.ready;
    const seen: string[] = [];
    client.onRendered((r) => seen.push(r.svg));
    client.render(req("a"));
    await tick();
    workers[0]!.memory = 150;
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    await tick();
    expect(workers).toHaveLength(2); // the spare
    expect(workers[0]!.terminated).toBe(false); // the user goes on typing on the first
    expect(workers[1]!.renders().map((r) => [JSON.parse(r.data).title, r.full])).toEqual([["a", true]]);
    workers[1]!.answer(workers[1]!.renders()[0]!.seq);
    await tick();
    expect(seen).toHaveLength(1); // the warm-up is nobody's render
    expect(client.recycled).toBe(1);
  });

  it("past the soft limit, swaps to the warm spare once the page is idle", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [], softLimitMB: 100, idleMs: 20 });
    await client.ready;
    client.render(req("a"));
    await tick();
    workers[0]!.memory = 150;
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    expect(workers[0]!.terminated).toBe(false); // not while the user may still be typing
    await new Promise((r) => setTimeout(r, 40));
    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(2); // no cold start: the spare took over
    await tick();
    expect(workers[1]!.renders().map((r) => r.full)).toEqual([true, true]); // its warm-up, then the page's
    expect(client.recycled).toBe(2);
  });

  it("past the hard limit, swaps to the warm spare at once; its warm-up result never reaches the page", async () => {
    // The 300-line document (2026-11-17): a cold worker took ~1.5 s to show
    // the page again every ~50 keystrokes; the spare was started and warmed
    // while the user typed, so the swap costs one whole render.
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [], softLimitMB: 100, hardLimitMB: 200, idleMs: 10_000 });
    await client.ready;
    const seen: string[] = [];
    client.onRendered((r) => seen.push(JSON.stringify(r.timings.wasmMB)));
    client.render(req("a"));
    await tick();
    workers[0]!.memory = 150; // past soft: a spare starts
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    await tick();
    const spare = workers[1]!;
    client.render(req("b"));
    await tick();
    workers[0]!.memory = 250; // past hard: swap
    workers[0]!.answer(workers[0]!.renders()[1]!.seq);
    client.render(req("c"));
    await tick();
    await tick();
    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(spare.renders().map((r) => [JSON.parse(r.data).title, r.full])).toEqual([["a", true], ["c", true]]);
    spare.memory = 60;
    spare.answer(spare.renders()[0]!.seq); // the warm-up's late answer
    await tick();
    expect(seen).toEqual(["150", "250"]);
    spare.answer(spare.renders()[1]!.seq);
    await tick();
    expect(seen).toEqual(["150", "250", "60"]);
  });

  it("does not swap to a spare started before a font was loaded: the font needs a fresh worker", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), {
      fonts: [],
      softLimitMB: 100,
      idleMs: 10_000,
      optionalFonts: { jp: { url: "/jp.otf", family: "Noto Sans JP" } },
    });
    await client.ready;
    client.render(req("a"));
    await tick();
    workers[0]!.memory = 150;
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    await tick();
    await tick();
    expect(workers).toHaveLength(2); // the spare, without the font
    client.render({ ...req("日本"), han: "jp" });
    await tick();
    workers[0]!.missing = ["日", "本"];
    workers[0]!.answer(workers[0]!.renders()[1]!.seq);
    await tick();
    expect(workers[1]!.terminated).toBe(true);
    expect(workers).toHaveLength(3);
    const init = workers[2]!.sent[0]!;
    expect(init.type === "init" && init.optionalFonts.map((f) => f.url)).toEqual(["/jp.otf"]);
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

  it("sends each image to a worker once, and again to the worker that replaces it (DS3)", async () => {
    const workers: FakeWorker[] = [];
    const client = new RenderClient(() => (workers[workers.length] = new FakeWorker()), { fonts: [], hardLimitMB: 100 });
    await client.ready;
    const logo = { path: `/assets/${"a".repeat(64)}.png`, bytes: new Uint8Array([1, 2, 3]) };
    const pic = { path: `/assets/${"b".repeat(64)}.svg`, bytes: new Uint8Array([4]) };
    const sent = (w: FakeWorker) => w.renders().map((r) => r.images.map((i) => i.path));
    client.render({ ...req("a"), images: [logo] });
    await tick();
    workers[0]!.answer(workers[0]!.renders()[0]!.seq);
    client.render({ ...req("b"), images: [logo, pic] });
    await tick();
    workers[0]!.memory = 150;
    workers[0]!.answer(workers[0]!.renders()[1]!.seq); // recycles
    await tick();
    expect(sent(workers[0]!)).toEqual([[logo.path], [pic.path]]);
    expect(sent(workers[1]!)).toEqual([[logo.path, pic.path]]);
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
