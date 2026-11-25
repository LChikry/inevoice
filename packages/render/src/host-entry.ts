/// <reference path="./assets.d.ts" />
// The WASM host without the page's side (no DOM): for a worker that renders
// PDFs only — the engine's, at issue.
import compilerWasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import rendererWasm from "@myriaddreamin/typst-ts-renderer/wasm?url";
import { stringsIn } from "./coverage";
import { fontsFor, type FontFile } from "./font-plan";
import { BUNDLED_FONT_URLS, BUNDLED_FONTS, OPTIONAL_FONTS } from "./fonts";
import type { OptionalFontId } from "./scripts";
import { WasmRenderer } from "./wasm-host";

export { BUNDLED_FONT_URLS, WasmRenderer };
export { hanPreference, type OptionalFontId } from "./scripts";

export type { FontFile };

/**
 * PDFs from the fonts this app serves: the bundled ones, and those loaded on
 * demand that the document's characters need (PLAN decision 26) — the same
 * choice the page's renderer makes (`fontsToLoad`), so the PDF prints what
 * the page showed. Everything loads with the first PDF, and stays.
 *
 * `pdf` returns the fonts the document was set with: the bundled ones, and
 * each on-demand font that prints a character of it — what an issued record
 * keeps.
 */
export function createPdfRenderer(
  fetchBytes: (url: string) => Promise<Uint8Array> = fetchFont,
  /** The WASM streamed from its URL (a browser), or read as bytes through `fetchBytes` (Node: the desktop's utility process). */
  options: { wasm: "url" | "bytes" } = { wasm: "url" },
) {
  let bundled: Promise<FontFile[]> | undefined;
  const optional = new Map<OptionalFontId, FontFile>();
  let host: { renderer: WasmRenderer; ids: string } | undefined;

  return {
    async pdf(
      design: string,
      data: string,
      prefer?: OptionalFontId,
      /** The images the design prints (DS3), at the paths the data names. */
      images: ReadonlyArray<{ path: string; bytes: Uint8Array }> = [],
    ): Promise<{ pdf: Uint8Array; fonts: FontFile[] }> {
      bundled ??= Promise.all(BUNDLED_FONTS.map(async ({ name, url }) => ({ name, bytes: await fetchBytes(url) })));
      const base = await bundled;
      const used = await fontsFor([...stringsIn(JSON.parse(data))], base, optional, async (id) => ({
        name: OPTIONAL_FONTS[id].name,
        bytes: await fetchBytes(OPTIONAL_FONTS[id].url),
      }), prefer);
      const ids = [...optional.keys()].join();
      if (!host || host.ids !== ids) {
        const { host: renderer } = await WasmRenderer.start({
          compilerModule: options.wasm === "bytes" ? () => fetchBytes(compilerWasm) : () => compilerWasm,
          rendererModule: options.wasm === "bytes" ? () => fetchBytes(rendererWasm) : () => rendererWasm,
          fonts: [...base, ...optional.values()].map((f) => f.bytes),
          fallbackFamilies: [...optional.keys()].map((id) => OPTIONAL_FONTS[id].family),
        });
        host = { renderer, ids };
      }
      return { pdf: await host.renderer.pdf(design, data, images), fonts: [...base, ...used] };
    },
  };
}

async function fetchFont(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load a font (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}
