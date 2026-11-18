import { FONTS_FILE, MAIN, TYPST_PROGRAM } from "@inevoice/document";
import {
  createTypstCompiler,
  createTypstRenderer,
  loadFonts,
  type RenderSession,
} from "@myriaddreamin/typst.ts";
import { CompileFormatEnum } from "@myriaddreamin/typst.ts/compiler";
import { Coverage, stringsIn } from "./coverage";
import { FieldBoxSchema, type FieldBox, type PageSize, type RenderTimings } from "./protocol";

/**
 * Typst's compiler (layout) and renderer (SVG) as typst.ts runs them —
 * WASM, kept warm so an edit pays only for what changed. The web's render
 * worker is a thin wrapper around this; tests run it in Node with the same
 * WASM, so what is measured and tested is what ships.
 *
 * Built on the spike's findings (spikes/typst/README.md):
 * - every render goes through `renderSvgDiff`, the first one too: the
 *   session tracks what it has sent (glyph definitions among it) only across
 *   diff renders, and the page patches its SVG in place;
 * - every render draws every page. typst.ts 0.7 can draw only a window of
 *   the document, but its windowed diffs are unsound: pages outside the
 *   window come out as empty stand-ins that all share one `data-tid`, and
 *   `patchRoot` then reorders them wrongly, so the page's SVG drifts from
 *   what the session believes it holds — stale pixels, wrong page offsets,
 *   and once the window moves, "no available resource for reuse" on every
 *   later patch. Measured in the browser: without a window an edit's SVG
 *   (0.1–0.2 ms) and DOM patch (~0.9 ms) cost the same at 26 and 300
 *   lines, since a diff only carries what changed; windowing saved only the
 *   first paint of a long document — the page's DOM apply of the first
 *   whole SVG, on the main thread: 300 lines, 14 ms against 63 ms.
 *   `patch.test.ts` checks that a patched page equals a whole render;
 * - fonts are the bundled ones, never a CDN;
 * - another document drops the compiler's caches.
 *
 * **Memory only grows.** typst.ts 0.7 never evicts Typst's memo caches and
 * offers no way to (its 0.8 candidates neither): measured in Node, about
 * 2.5 MB per edit of LS-001, without end. Linear memory is freed only with
 * its worker, so the client recycles the worker (`RenderClient`).
 */

type WasmModule = () => string | ArrayBuffer | Uint8Array | Promise<string | ArrayBuffer | Uint8Array>;

export interface RenderOutput {
  svg: string;
  diff: boolean;
  fields: FieldBox[];
  pages: PageSize[];
  warnings: string[];
  /** The characters in the data that none of the host's fonts can print. */
  missing: string[];
  timings: RenderTimings;
}

export class WasmRenderer {
  private readonly compiler = createTypstCompiler();
  private readonly renderer = createTypstRenderer();
  private coverage!: Coverage;
  private server!: Parameters<Parameters<ReturnType<typeof createTypstCompiler>["withIncrementalServer"]>[0]>[0];
  private session!: RenderSession;
  private endSession: (() => void) | undefined;
  private endServer: (() => void) | undefined;
  private sessionHasDoc = false;
  private docKey: string | undefined;
  private readonly encoder = new TextEncoder();
  private readonly memory: () => number;
  private readonly fallbackFamilies: string;

  private constructor(memory: () => number, fallbackFamilies: readonly string[]) {
    this.memory = memory;
    this.fallbackFamilies = JSON.stringify(fallbackFamilies);
  }

  /** The fixed files: the program, the families of the fonts loaded on demand, and the images given so far. */
  private prime(): void {
    this.compiler.addSource(MAIN, TYPST_PROGRAM);
    this.compiler.mapShadow(FONTS_FILE, this.encoder.encode(this.fallbackFamilies));
    for (const [path, bytes] of this.images) this.compiler.mapShadow(path, bytes);
  }

  /** The images given so far, by path. Kept for the life of this host: a path is named by its bytes' hash, so it never changes. */
  private readonly images = new Map<string, Uint8Array>();

  /** Gives the compiler `images` (DS3); one it has already is skipped. */
  mapImages(images: ReadonlyArray<{ path: string; bytes: Uint8Array }>): void {
    for (const { path, bytes } of images) {
      if (this.images.has(path)) continue;
      this.images.set(path, bytes);
      this.compiler.mapShadow(path, bytes);
    }
  }

  /** Starts both WASM modules with `fonts`; resolves with how long each step took. */
  static async start(options: {
    compilerModule: WasmModule;
    rendererModule: WasmModule;
    fonts: Uint8Array[];
    /**
     * The families, among `fonts`, of those loaded on demand (CJK): the
     * program falls back to them after the bundled ones, in this order.
     */
    fallbackFamilies?: readonly string[];
    /** WASM memory held, MB (the caller knows how to read it). */
    memory?: () => number;
  }): Promise<{ host: WasmRenderer; timings: Record<string, number> }> {
    const host = new WasmRenderer(options.memory ?? (() => 0), options.fallbackFamilies ?? []);
    const timings: Record<string, number> = {};
    let t = performance.now();
    host.coverage = new Coverage(options.fonts);
    await host.compiler.init({
      getModule: options.compilerModule as never,
      // Our fonts only: nothing is fetched from a CDN, which an offline app could not rely on.
      beforeBuild: [loadFonts(options.fonts, { assets: false })],
    });
    timings["compiler"] = performance.now() - t;
    t = performance.now();
    await host.renderer.init({ getModule: options.rendererModule as never });
    timings["renderer"] = performance.now() - t;
    host.prime();
    await host.newServer();
    await host.newSession();
    return { host, timings };
  }

  // Both libraries scope their stateful objects to a callback, alive until
  // its promise settles: each is held by a promise resolved when replaced.
  private async newServer(): Promise<void> {
    this.endServer?.();
    await new Promise<void>((ready) => {
      void this.compiler.withIncrementalServer(async (s) => {
        this.server = s;
        ready();
        await new Promise<void>((end) => (this.endServer = end));
      });
    });
  }

  private async newSession(): Promise<void> {
    this.endSession?.();
    await new Promise<void>((ready) => {
      void this.renderer.runWithSession(async (s) => {
        this.session = s;
        this.sessionHasDoc = false;
        ready();
        await new Promise<void>((end) => (this.endSession = end));
      });
    });
  }

  /**
   * Lays out `design` and `data` (JSON) for document `docKey` and returns the
   * SVG — a diff against the last one returned, unless this is the first,
   * `full` is asked or the document changed — with every field's box.
   */
  async render(request: {
    docKey: string;
    design: string;
    data: string;
    full: boolean;
    /** Images this host has not been given yet. */
    images?: ReadonlyArray<{ path: string; bytes: Uint8Array }>;
  }): Promise<RenderOutput> {
    if (request.docKey !== this.docKey) {
      // Another document: drop what the last one cached.
      this.docKey = request.docKey;
      await this.compiler.reset();
      this.prime();
      await this.newServer();
      await this.newSession();
    } else if (request.full) {
      this.server.reset();
      await this.newSession();
    }
    if (request.images) this.mapImages(request.images);
    this.compiler.mapShadow("/design.json", this.encoder.encode(request.design));
    this.compiler.mapShadow("/data.json", this.encoder.encode(request.data));

    let t = performance.now();
    const compiled = await this.compiler.compile({ mainFilePath: MAIN, incrementalServer: this.server, diagnostics: "unix" });
    const compile = performance.now() - t;
    if (!compiled.result) {
      this.docKey = undefined; // the session no longer matches what the page holds
      throw new Error(`The page could not be laid out: ${diagnosticsOf(compiled.diagnostics).join("; ")}`);
    }

    t = performance.now();
    this.renderer.manipulateData({
      renderSession: this.session,
      action: this.sessionHasDoc ? "merge" : "reset",
      data: compiled.result,
    });
    const diff = this.sessionHasDoc;
    this.sessionHasDoc = true;
    const load = performance.now() - t;

    t = performance.now();
    const svg = this.renderer.renderSvgDiff({ renderSession: this.session });
    const svgMs = performance.now() - t;

    t = performance.now();
    // A query runs against its own snapshot, compiled first; Typst's
    // memoisation makes that second compile nearly free.
    const raw = await this.compiler.runWithWorld({ mainFilePath: MAIN }, async (world) => {
      await world.compile({ diagnostics: "unix" });
      return world.query({ selector: "<field>", field: "value" });
    });
    const parsed = FieldBoxSchema.array().safeParse(raw);
    const fields = parsed.success ? parsed.data : [];
    const query = performance.now() - t;

    const pages: PageSize[] = this.session.retrievePagesInfo().map((p) => ({ width: p.width, height: p.height }));
    const missing = this.missing(request.data);
    const warnings = diagnosticsOf(compiled.diagnostics);
    return {
      svg,
      diff,
      fields,
      pages,
      warnings,
      missing,
      timings: { compile, load, svg: svgMs, query, artifactBytes: compiled.result.byteLength, wasmMB: this.memory() },
    };
  }

  /**
   * The characters in `data` (a record view, JSON) that none of this host's
   * fonts can print. Typst draws each as an empty box and says nothing, so
   * the caller must: load a font that has them (`fontsToLoad`), or tell the
   * user (`missingWarning`).
   */
  missing(data: string): string[] {
    return this.coverage.missing(stringsIn(JSON.parse(data)));
  }

  /** The PDF of `design` and `data` (print mode): the same layout as the page. */
  async pdf(design: string, data: string, images: ReadonlyArray<{ path: string; bytes: Uint8Array }> = []): Promise<Uint8Array> {
    this.mapImages(images);
    this.compiler.mapShadow("/design.json", this.encoder.encode(design));
    this.compiler.mapShadow("/data.json", this.encoder.encode(data));
    const res = await this.compiler.compile({ mainFilePath: MAIN, format: CompileFormatEnum.pdf, diagnostics: "unix" });
    // The next render compiles the page's files again: its diff must not be against these.
    this.docKey = undefined;
    if (!res.result) throw new Error(`The PDF could not be made: ${diagnosticsOf(res.diagnostics).join("; ")}`);
    return res.result;
  }
}

function diagnosticsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((d) => (typeof d === "string" ? d : JSON.stringify(d))).filter((d) => d.trim() !== "");
}
