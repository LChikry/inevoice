// @vitest-environment jsdom
import { computeTotals, type DraftDocument, type Line } from "@inevoice/core/v3";
import { CLASSIC, ls001, LS001_PAYMENTS, recordView } from "@inevoice/document";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applySvg } from "./client";
import { WasmRenderer } from "./wasm-host";

/**
 * The page shows a render by patching the last one's SVG with a diff. That
 * is only right if, after any run of edits, the patched page is what a whole
 * render of the same state draws — the property typst.ts 0.7's windowed
 * diffs broke (stand-in pages sharing one id, reordered by `patchRoot`). The steps are rendered twice: as diffs
 * patched into one page, then each whole (another document key resets the
 * renderer); every patched page must equal its whole render. (One renderer:
 * two typst.ts renderers in one process share and free each other's state.)
 */
const require = createRequire(import.meta.url);
const wasm = (pkg: string) => readFileSync(require.resolve(`${pkg}/wasm`));
const fontDir = join(__dirname, "../../document/fonts");
const fonts = readdirSync(fontDir)
  .filter((f) => f.endsWith(".ttf"))
  .map((f) => new Uint8Array(readFileSync(join(fontDir, f))));
const started = WasmRenderer.start({
    compilerModule: () => wasm("@myriaddreamin/typst-ts-web-compiler"),
    rendererModule: () => wasm("@myriaddreamin/typst-ts-renderer"),
    fonts,
  }).then((s) => s.host);

const request = (doc: DraftDocument, docKey: string, full = false) => ({
  docKey,
  design: JSON.stringify(CLASSIC),
  data: JSON.stringify(recordView(doc, computeTotals(doc, LS001_PAYMENTS), { mode: "edit" }).data),
  full,
});

/**
 * A page's tree, one line per element: its tag and attributes, sorted.
 * Two spellings of one drawing are made equal: the diff's `data-reuse-from`
 * markers, and an identity translate a patched group may lack.
 */
function pages(container: HTMLElement): string[] {
  const svg = container.querySelector("svg")!;
  // (Children by hand: the test DOM has no `:scope` selectors.)
  const groups = [...svg.children].filter((c) => c.tagName.toLowerCase() === "g");
  const lines = (el: Element, depth: number, out: string[]) => {
    const attrs = [...el.attributes]
      .filter((a) => a.name !== "data-reuse-from" && !(a.name === "transform" && /^translate\(-?0(\.0+)?, ?-?0(\.0+)?\)$/.test(a.value)))
      .map((a) => `${a.name}=${a.value}`)
      .sort()
      .join(" ");
    out.push(`${" ".repeat(depth)}${el.tagName.toLowerCase()} ${attrs}`);
    for (const c of el.children) lines(c, depth + 1, out);
    return out;
  };
  return groups.map((g) => lines(g, 0, []).join("\n"));
}

describe("a patched page", () => {
  it("equals a whole render after edits, wraps, inserts, removals and undos", async () => {
    const host = await started;
    const doc = ls001();
    const original = structuredClone(doc);
    const line = (i: number, change: Partial<Line>) => (doc.lines[i] = { ...doc.lines[i]!, ...change });
    const steps: Array<[string, () => void]> = [
      ["the first render", () => {}],
      ["a quantity", () => line(0, { quantity: "3" })],
      ["the quantity back", () => line(0, { quantity: "1" })],
      ["a title that wraps", () => line(1, { title: "A title long enough to wrap onto a second line in the item column of the table" })],
      ["a line inserted (rows move, a page grows)", () => doc.lines.splice(2, 0, { ...doc.lines[2]!, id: "line-new", title: "Inserted" })],
      ["lines removed (a page goes)", () => doc.lines.splice(0, 12)],
      ["the last line", () => line(doc.lines.length - 1, { title: "Last" })],
      ["back to the start (undo all)", () => Object.assign(doc, structuredClone(original))],
      ["an edit after that", () => line(0, { title: "After" })],
      ["lines removed again", () => doc.lines.splice(0, 12)],
      ["and back", () => Object.assign(doc, structuredClone(original))],
    ];
    const states: DraftDocument[] = [];
    const page = document.createElement("div");
    const patched: Array<{ pages: string[]; count: number; diff: boolean }> = [];
    for (const [, change] of steps) {
      change();
      states.push(structuredClone(doc));
      const out = await host.render(request(doc, "page"));
      applySvg(page, out.svg, out.diff);
      patched.push({ pages: pages(page), count: out.pages.length, diff: out.diff });
    }
    for (const [i, [name]] of steps.entries()) {
      const fresh = document.createElement("div");
      const out = await host.render(request(states[i]!, `whole-${i}`));
      expect(out.diff).toBe(false);
      applySvg(fresh, out.svg, false);
      const want = pages(fresh);
      expect(want.length, name).toBe(out.pages.length);
      expect(patched[i]!.diff, name).toBe(i > 0);
      expect(patched[i]!.count, name).toBe(out.pages.length);
      expect([...patched[i]!.pages].sort(), name + " (as a set)").toEqual([...want].sort());
      expect(patched[i]!.pages, name).toEqual(want);
    }
  }, 120_000);

  it("equals a whole render through a seeded run of 40 random edits", async () => {
    const host = await started;
    const doc = ls001();
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
    const states: DraftDocument[] = [];
    const patched: string[][] = [];
    const page = document.createElement("div");
    for (let k = 0; k < 40; k++) {
      const i = rand(doc.lines.length);
      const at = doc.lines[i]!;
      switch (rand(5)) {
        case 0:
          doc.lines.splice(i, 0, { ...at, id: `line-r${k}`, title: `Random ${k}`, citations: [] });
          break;
        case 1:
          if (doc.lines.length > 1) doc.lines.splice(i, 1);
          break;
        case 2:
          doc.lines[i] = { ...at, title: k % 2 ? `Retitled ${k} with words enough to wrap the item column of this table` : `R${k}` };
          break;
        case 3:
          doc.lines[i] = { ...at, quantity: String(1 + rand(40)) };
          break;
        default: {
          const [moved] = doc.lines.splice(i, 1);
          doc.lines.splice(rand(doc.lines.length + 1), 0, moved!);
        }
      }
      states.push(structuredClone(doc));
      const out = await host.render(request(doc, "random"));
      applySvg(page, out.svg, out.diff);
      patched.push(pages(page));
    }
    for (const [k, state] of states.entries()) {
      const fresh = document.createElement("div");
      const out = await host.render(request(state, `random-whole-${k}`));
      applySvg(fresh, out.svg, false);
      expect(patched[k], `edit ${k}`).toEqual(pages(fresh));
    }
  }, 120_000);
});
