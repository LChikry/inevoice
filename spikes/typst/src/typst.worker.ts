/// <reference lib="webworker" />
import {
  createTypstCompiler,
  createTypstRenderer,
  loadFonts,
  type RenderSession,
} from "@myriaddreamin/typst.ts";
import { CompileFormatEnum } from "@myriaddreamin/typst.ts/compiler";
import compilerWasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import rendererWasm from "@myriaddreamin/typst-ts-renderer/wasm?url";
import template from "./invoice.typ?raw";
import type { FieldBox, FromWorker, Mode, PageBox, ToWorker } from "./protocol";

/**
 * Everything Typst runs here: the compiler (layout) and the renderer (SVG),
 * both kept warm for the whole session so each edit pays only for what
 * changed. The page posts the invoice's view as JSON; this answers with the
 * SVG of every page and where each editable field landed.
 */

const scope = self as unknown as DedicatedWorkerGlobalScope;

// Every WASM instance's linear memory, captured as it is created, so each
// render can report how much the compiler and renderer hold. (The browser's
// own memory API is not available in every embedder.) Linear memory only
// grows, so this is a high-water mark — which is what a leak would move.
const memories: WebAssembly.Memory[] = [];
function capture<T>(result: T): T {
  const inst = (result as { instance?: WebAssembly.Instance }).instance ?? (result as unknown as WebAssembly.Instance);
  for (const v of Object.values(inst.exports ?? {})) if (v instanceof WebAssembly.Memory) memories.push(v);
  return result;
}
const instantiate = WebAssembly.instantiate.bind(WebAssembly);
const instantiateStreaming = WebAssembly.instantiateStreaming.bind(WebAssembly);
WebAssembly.instantiate = ((...args: Parameters<typeof instantiate>) => instantiate(...args).then(capture)) as typeof WebAssembly.instantiate;
WebAssembly.instantiateStreaming = ((...args: Parameters<typeof instantiateStreaming>) =>
  instantiateStreaming(...args).then(capture)) as typeof WebAssembly.instantiateStreaming;
const wasmMB = () => memories.reduce((sum, m) => sum + m.buffer.byteLength, 0) / 1048576;
const post = (msg: FromWorker, transfer: Transferable[] = []) => scope.postMessage(msg, transfer);
const now = () => performance.now();
const encoder = new TextEncoder();

const MAIN = "/main.typ";
const compiler = createTypstCompiler();
const renderer = createTypstRenderer();

// Both libraries scope their stateful objects to a callback. The spike keeps
// them for its whole life by never letting the callbacks return.
const forever = new Promise<never>(() => {});
let server: Parameters<Parameters<typeof compiler.withIncrementalServer>[0]>[0];
let session: RenderSession;
let sessionHasDoc = false;

async function init(fonts: Record<string, string>, cold: boolean) {
  // A fresh URL defeats both the HTTP cache and the compiled-code cache.
  const bust = (url: string) => (cold ? `${url}${url.includes("?") ? "&" : "?"}cold=${Date.now()}` : url);
  const timings: Record<string, number> = {};
  let t = now();
  const fontBytes = await Promise.all(
    Object.values(fonts).map(async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer())),
  );
  timings["fetch fonts"] = now() - t;

  t = now();
  await compiler.init({
    getModule: () => bust(compilerWasm),
    // Our fonts only: nothing is fetched from a CDN, which an offline app
    // could not rely on anyway.
    beforeBuild: [loadFonts(fontBytes, { assets: false })],
  });
  timings["compiler wasm + fonts"] = now() - t;

  t = now();
  await renderer.init({ getModule: () => bust(rendererWasm) });
  timings["renderer wasm"] = now() - t;

  compiler.addSource(MAIN, template);
  await new Promise<void>((ready) => {
    void compiler.withIncrementalServer(async (s) => {
      server = s;
      ready();
      return forever;
    });
  });
  await new Promise<void>((ready) => {
    void renderer.runWithSession(async (s) => {
      session = s;
      ready();
      return forever;
    });
  });
  post({ type: "ready", timings });
}

let lastMode: Mode | undefined;

async function render(seq: number, data: string, mode: Mode) {
  compiler.mapShadow("/data.json", encoder.encode(data));
  const delta = mode !== "full";
  // Deltas are relative to what the receiver already holds. A switch of mode
  // changes the receiver (this worker or the page), so start from a whole
  // document again.
  if (mode !== lastMode) {
    server.reset();
    sessionHasDoc = false;
    lastMode = mode;
  }

  let t = now();
  const compiled = delta
    ? await compiler.compile({ mainFilePath: MAIN, incrementalServer: server, diagnostics: "unix" })
    : await compiler.compile({ mainFilePath: MAIN, format: CompileFormatEnum.vector, diagnostics: "unix" });
  const compile = now() - t;
  if (!compiled.result) throw new Error(`compile failed: ${JSON.stringify(compiled.diagnostics)}`);
  const artifactBytes = compiled.result.byteLength;

  // The worker's own session follows along in every mode — it is what knows
  // the page geometry. A delta merges into what it holds; a full result
  // replaces it.
  t = now();
  renderer.manipulateData({
    renderSession: session,
    action: delta && sessionHasDoc ? "merge" : "reset",
    data: compiled.result,
  });
  const sessionHadDoc = sessionHasDoc;
  sessionHasDoc = true;
  const load = now() - t;

  t = now();
  // In `patch` mode every render goes through renderSvgDiff, the first one
  // included: the session tracks what it has already sent — glyph
  // definitions among it — only across diff renders. Starting from a plain
  // renderSvg left glyphs first used in a later edit out of the page
  // entirely ("rig" printed as "ri"). A diff refers to elements by content
  // hash, so it is only valid against the previous diff's result — hence the
  // reset of `server` and `session` above whenever the mode changes.
  const diff = mode === "patch" && sessionHadDoc;
  const svg =
    mode === "patch"
      ? renderer.renderSvgDiff({ renderSession: session })
      : await renderer.renderSvg({ renderSession: session });
  const svgMs = now() - t;

  t = now();
  // A query runs against its own snapshot, which has to be compiled first;
  // Typst's memoisation makes that second compile nearly free.
  const fields = await compiler.runWithWorld({ mainFilePath: MAIN }, async (world) => {
    await world.compile({ diagnostics: "unix" });
    return (await world.query({ selector: "<field>", field: "value" })) as FieldBox[];
  });
  const query = now() - t;

  const pages = session.retrievePagesInfo().map(
    (p): PageBox => ({ pageOffset: p.pageOffset, width: p.width, height: p.height }),
  );

  post({
    type: "rendered",
    seq,
    svg,
    diff,
    fields,
    pages,
    timings: { compile, load, svg: svgMs, query, artifactBytes, wasmMB: wasmMB() },
  });
}

async function pdf(data: string) {
  compiler.mapShadow("/data.json", encoder.encode(data));
  const t = now();
  const res = await compiler.compile({ mainFilePath: MAIN, format: CompileFormatEnum.pdf, diagnostics: "unix" });
  if (!res.result) throw new Error(`pdf failed: ${JSON.stringify(res.diagnostics)}`);
  const bytes = res.result;
  post({ type: "pdf", bytes, ms: now() - t }, [bytes.buffer]);
}

// One job at a time, in order.
let queue: Promise<void> = Promise.resolve();
scope.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  queue = queue.then(async () => {
    try {
      if (msg.type === "init") await init(msg.fonts, msg.cold);
      else if (msg.type === "render") await render(msg.seq, msg.data, msg.mode);
      else await pdf(msg.data);
    } catch (err) {
      post({ type: "error", message: err instanceof Error ? err.stack ?? err.message : String(err) });
    }
  });
};
