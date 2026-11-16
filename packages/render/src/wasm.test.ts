import { computeTotals, type DraftDocument } from "@inevoice/core";
import { CLASSIC, ls001, LS001_PAYMENTS, recordView } from "@inevoice/document";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WasmRenderer } from "./wasm-host";

/**
 * The render host the web ships — typst.ts's WASM compiler and renderer —
 * run in Node: the worker's timings (edit → SVG and field boxes, no DOM)
 * and its memory over a long session.
 */
const require = createRequire(import.meta.url);
const wasm = (pkg: string) => readFileSync(require.resolve(`${pkg}/wasm`));
const fontDir = join(__dirname, "../../document/fonts");
const fonts = readdirSync(fontDir)
  .filter((f) => f.endsWith(".ttf"))
  .map((f) => new Uint8Array(readFileSync(join(fontDir, f))));

// Linear memory, read from the instances as typst.ts makes them.
const memories: WebAssembly.Memory[] = [];
const instantiate = WebAssembly.instantiate.bind(WebAssembly);
WebAssembly.instantiate = (async (...args: Parameters<typeof instantiate>) => {
  const r = (await instantiate(...args)) as unknown as { instance?: WebAssembly.Instance } & WebAssembly.Instance;
  const inst = r.instance ?? r;
  for (const v of Object.values(inst.exports)) if (v instanceof WebAssembly.Memory) memories.push(v);
  return r;
}) as typeof WebAssembly.instantiate;
const memoryMB = () => memories.reduce((s, m) => s + m.buffer.byteLength, 0) / 1048576;

const started = WasmRenderer.start({
  compilerModule: () => wasm("@myriaddreamin/typst-ts-web-compiler"),
  rendererModule: () => wasm("@myriaddreamin/typst-ts-renderer"),
  fonts,
  memory: memoryMB,
});

function request(doc: DraftDocument, docKey: string) {
  const { data } = recordView(doc, computeTotals(doc, LS001_PAYMENTS), { mode: "edit" });
  return { docKey, design: JSON.stringify(CLASSIC), data: JSON.stringify(data), window: null, full: false };
}

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return { median: s[Math.floor(s.length / 2)]!, p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]! };
}

describe("the WASM render host", () => {
  it("lays out LS-001, reporting every line's fields, and diffs after the first render", async () => {
    const { host } = await started;
    const doc = ls001();
    const first = await host.render(request(doc, "a"));
    expect(first.diff).toBe(false);
    expect(first.pages.length).toBeGreaterThanOrEqual(2);
    for (const line of doc.lines) expect(first.fields.map((f) => f.id)).toContain(`lines.${line.id}.title`);
    doc.lines[0] = { ...doc.lines[0]!, title: "Edited" };
    const second = await host.render(request(doc, "a"));
    expect(second.diff).toBe(true);
    expect(second.svg.length).toBeLessThan(first.svg.length);
    expect(second.warnings).toEqual([]);
  }, 60_000);

  it("reports the characters none of its fonts has, instead of printing an empty box in silence", async () => {
    const { host } = await started;
    const doc = ls001();
    doc.lines[0] = { ...doc.lines[0]!, title: "Tea 🍵 — 茶" };
    const out = await host.render(request(doc, "b"));
    expect(out.missing).toEqual(["🍵", "茶"]);
    expect(out.warnings).toEqual([]);
  }, 60_000);

  // PLAN decision 26: a real Japanese IME session printed 日本語 as three
  // empty boxes. With the font loaded on demand, the same text is drawn —
  // in the page's SVG and in the PDF — and nothing is reported missing.
  it("prints CJK text once its font is loaded, on the page and in the PDF", async () => {
    const jp = new Uint8Array(readFileSync(join(fontDir, "NotoSansJP-Regular.otf")));
    const { host } = await WasmRenderer.start({
      compilerModule: () => wasm("@myriaddreamin/typst-ts-web-compiler"),
      rendererModule: () => wasm("@myriaddreamin/typst-ts-renderer"),
      fonts: [...fonts, jp],
      fallbackFamilies: ["Noto Sans JP"],
    });
    const { host: plain } = await started;
    const doc = ls001();
    doc.lines[0] = { ...doc.lines[0]!, title: "日本語のタイトル" };
    doc.buyer = { ...doc.buyer!, name: "株式会社テスト" };
    const without = await plain.render(request(doc, "cjk"));
    expect([...without.missing].sort()).toEqual([...new Set("日本語のタイトル株式会社テスト")].sort());
    const out = await host.render(request(doc, "cjk"));
    expect(out.missing).toEqual([]);
    expect(out.warnings).toEqual([]);
    // Drawn: the glyphs are outlines the tofu box is not (far more path data).
    expect(out.svg.length).toBeGreaterThan(without.svg.length + 2000);
    const print = recordView(doc, computeTotals(doc, LS001_PAYMENTS), { mode: "print" }).data;
    const pdf = await host.pdf(JSON.stringify(CLASSIC), JSON.stringify(print));
    const text = Buffer.from(pdf).toString("latin1");
    expect(text).toMatch(/NotoSansJP/);
    // A family that is not loaded is never named: Typst would warn of it.
    const again = await plain.render(request(ls001(), "cjk-2"));
    expect(again.warnings).toEqual([]);
  }, 120_000);

  for (const lines of [26, 100, 300]) {
    it(`times 15 edits at ${lines} lines`, async () => {
      const { host } = await started;
      const doc = ls001({ lineCount: lines });
      await host.render(request(doc, `t${lines}`));
      const total: number[] = [];
      const parts = { compile: [] as number[], svg: [] as number[], query: [] as number[] };
      for (let k = 0; k < 15; k++) {
        doc.lines[5] = { ...doc.lines[5]!, title: `Instrumentation run 06 · edit ${k}` };
        const t = performance.now();
        const out = await host.render(request(doc, `t${lines}`));
        total.push(performance.now() - t);
        parts.compile.push(out.timings.compile);
        parts.svg.push(out.timings.svg);
        parts.query.push(out.timings.query);
      }
      const s = stats(total);
      console.log(
        `WASM, ${lines} lines: render median ${s.median.toFixed(1)} ms, p95 ${s.p95.toFixed(1)} ms ` +
          `(compile ${stats(parts.compile).median.toFixed(1)}, svg ${stats(parts.svg).median.toFixed(1)}, ` +
          `query ${stats(parts.query).median.toFixed(1)}) · memory ${memoryMB().toFixed(0)} MB`,
      );
    }, 120_000);
  }

  // typst.ts never evicts its memo caches, so a worker's memory grows with
  // every edit and only recycling the worker bounds it (RenderClient). This
  // guards the rate, so a change that makes each edit cost more is caught.
  it("grows memory by a bounded amount per edit (the client recycles the worker)", async () => {
    const { host } = await started;
    const doc = ls001();
    await host.render(request(doc, "soak"));
    const readings: number[] = [];
    for (let k = 0; k < 200; k++) {
      doc.lines[5] = { ...doc.lines[5]!, title: `Soak edit ${k}` };
      await host.render(request(doc, "soak"));
      if (k % 50 === 49) readings.push(memoryMB());
    }
    const perEdit = (readings[3]! - readings[0]!) / 150;
    console.log(`WASM memory every 50 edits: ${readings.map((m) => m.toFixed(0)).join(" → ")} MB (${perEdit.toFixed(2)} MB per edit)`);
    expect(perEdit).toBeLessThan(5);
  }, 300_000);
});
