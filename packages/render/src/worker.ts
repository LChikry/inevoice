/// <reference lib="webworker" />
/// <reference path="./assets.d.ts" />
import compilerWasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import rendererWasm from "@myriaddreamin/typst-ts-renderer/wasm?url";
import { ToRenderSchema, type FromRender, type ToRender } from "./protocol";
import { WasmRenderer } from "./wasm-host";

/**
 * The web's render host: `WasmRenderer` in a worker, one job at a time.
 * Every message in is validated; one that does not parse is answered with an
 * error, never acted on.
 */
const scope = self as unknown as DedicatedWorkerGlobalScope;

// Every WASM instance's linear memory, captured as it is made, so each
// render can report what the compiler and renderer hold (a high-water mark:
// linear memory only grows — which is why the client recycles this worker).
const memories: WebAssembly.Memory[] = [];
function capture<T>(result: T): T {
  const inst =
    (result as { instance?: WebAssembly.Instance }).instance ?? (result as unknown as WebAssembly.Instance);
  for (const v of Object.values(inst.exports ?? {})) if (v instanceof WebAssembly.Memory) memories.push(v);
  return result;
}
const instantiate = WebAssembly.instantiate.bind(WebAssembly);
const instantiateStreaming = WebAssembly.instantiateStreaming.bind(WebAssembly);
WebAssembly.instantiate = ((...args: Parameters<typeof instantiate>) =>
  instantiate(...args).then(capture)) as typeof WebAssembly.instantiate;
WebAssembly.instantiateStreaming = ((...args: Parameters<typeof instantiateStreaming>) =>
  instantiateStreaming(...args).then(capture)) as typeof WebAssembly.instantiateStreaming;

const post = (msg: FromRender, transfer: Transferable[] = []) => scope.postMessage(msg, transfer);
let host: WasmRenderer | undefined;

async function handle(msg: ToRender): Promise<void> {
  if (msg.type === "init") {
    const t = performance.now();
    const fonts = await Promise.all(msg.fonts.map(async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer())));
    // A font loaded on demand may be out of reach (offline, never used
    // before): the renderer starts without it, and says which.
    const optional = await Promise.all(
      msg.optionalFonts.map(async (f) => {
        try {
          const res = await fetch(f.url);
          if (!res.ok) throw new Error(String(res.status));
          return { ...f, bytes: new Uint8Array(await res.arrayBuffer()) };
        } catch {
          return { ...f, bytes: undefined };
        }
      }),
    );
    const got = optional.filter((f): f is typeof f & { bytes: Uint8Array<ArrayBuffer> } => f.bytes !== undefined);
    const fontsMs = performance.now() - t;
    const started = await WasmRenderer.start({
      compilerModule: () => compilerWasm,
      rendererModule: () => rendererWasm,
      fonts: [...fonts, ...got.map((f) => f.bytes)],
      fallbackFamilies: got.map((f) => f.family),
      memory: () => memories.reduce((sum, m) => sum + m.buffer.byteLength, 0) / 1048576,
    });
    host = started.host;
    post({
      type: "ready",
      timings: { fonts: fontsMs, ...started.timings },
      failedFonts: optional.filter((f) => f.bytes === undefined).map((f) => f.url),
    });
    return;
  }
  if (!host) throw new Error("The renderer is not started");
  if (msg.type === "render") {
    const out = await host.render(msg);
    post({ type: "rendered", seq: msg.seq, ...out });
  } else {
    // pdf-lib loads with the first export, never with the renderer.
    const pdf = await import("@inevoice/pdf");
    const files =
      msg.source.kind === "draft"
        ? await pdf.draftFiles(await host.pdf(msg.source.design, msg.source.data, msg.source.images), msg.language, msg.annexes, msg.mode, msg.baseName)
        : await pdf.issuedFiles(
            msg.source.sent,
            (await Promise.all(msg.annexes.map((a) => pdf.pageCount(a.bytes)))).reduce((n, c) => n + c, 0),
            msg.language,
            msg.mode,
            msg.baseName,
          );
    post({ type: "files", id: msg.id, files }, files.map((f) => f.bytes.buffer as ArrayBuffer).filter((b, i, all) => all.indexOf(b) === i));
  }
}

let queue: Promise<void> = Promise.resolve();
scope.onmessage = (e: MessageEvent<unknown>) => {
  const parsed = ToRenderSchema.safeParse(e.data);
  if (!parsed.success) {
    // Still answer the request it claims to be, so its caller is not left waiting.
    const raw = e.data as { id?: unknown; seq?: unknown } | null;
    post({
      type: "error",
      message: `Not a render request: ${parsed.error.message}`,
      ...(typeof raw?.id === "number" ? { id: raw.id } : {}),
      ...(typeof raw?.seq === "number" ? { seq: raw.seq } : {}),
    });
    return;
  }
  const msg = parsed.data;
  queue = queue.then(() =>
    handle(msg).catch((err: unknown) =>
      post({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
        ...(msg.type === "render" ? { seq: msg.seq } : {}),
        ...(msg.type === "files" ? { id: msg.id } : {}),
      }),
    ),
  );
};
