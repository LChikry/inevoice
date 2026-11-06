/// <reference path="./assets.d.ts" />
// The WASM host without the page's side (no DOM): for a worker that renders
// PDFs only — the engine's, at issue.
import compilerWasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import rendererWasm from "@myriaddreamin/typst-ts-renderer/wasm?url";
import { BUNDLED_FONT_URLS } from "./fonts";
import { WasmRenderer } from "./wasm-host";

export { BUNDLED_FONT_URLS, WasmRenderer };

/** A WasmRenderer started with the bundled fonts, fetched from this app; and those fonts' bytes. */
export async function startBundledRenderer(): Promise<{ host: WasmRenderer; fonts: Array<{ url: string; bytes: Uint8Array }> }> {
  const fonts = await Promise.all(
    BUNDLED_FONT_URLS.map(async (url) => ({ url, bytes: new Uint8Array(await (await fetch(url)).arrayBuffer()) })),
  );
  const { host } = await WasmRenderer.start({
    compilerModule: () => compilerWasm,
    rendererModule: () => rendererWasm,
    fonts: fonts.map((f) => f.bytes),
  });
  return { host, fonts };
}
