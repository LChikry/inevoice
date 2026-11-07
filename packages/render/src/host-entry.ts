/// <reference path="./assets.d.ts" />
// The WASM host without the page's side (no DOM): for a worker that renders
// PDFs only — the engine's, at issue.
import compilerWasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import rendererWasm from "@myriaddreamin/typst-ts-renderer/wasm?url";
import { BUNDLED_FONT_URLS, BUNDLED_FONTS } from "./fonts";
import { WasmRenderer } from "./wasm-host";

export { BUNDLED_FONT_URLS, WasmRenderer };

/** A WasmRenderer started with the bundled fonts, fetched from this app; and those fonts' bytes. */
export async function startBundledRenderer(): Promise<{ host: WasmRenderer; fonts: Array<{ name: string; url: string; bytes: Uint8Array }> }> {
  const fonts = await Promise.all(
    BUNDLED_FONTS.map(async ({ name, url }) => ({ name, url, bytes: new Uint8Array(await (await fetch(url)).arrayBuffer()) })),
  );
  const { host } = await WasmRenderer.start({
    compilerModule: () => compilerWasm,
    rendererModule: () => rendererWasm,
    fonts: fonts.map((f) => f.bytes),
  });
  return { host, fonts };
}
