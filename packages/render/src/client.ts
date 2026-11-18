/// <reference path="./assets.d.ts" />
import type { Design, PageData } from "@inevoice/document";
import { patchRoot } from "@myriaddreamin/typst.ts/dist/esm/render/svg/patch.mjs";
import { BUNDLED_FONT_URLS, OPTIONAL_FONTS } from "./fonts";
import { fontsToLoad, type OptionalFontId } from "./scripts";
import type { FieldBox, FromRender, ImageFile, PageSize, RenderTimings, ToRender } from "./protocol";

/**
 * The page's side of the render worker.
 *
 * **Latest only.** While a render is in flight, newer requests replace each
 * other and only the newest is sent when it returns: typing faster than
 * Typst lays out never builds a queue. Each result says when the oldest edit
 * it shows was made, so edit → pixels is measured from the keystroke.
 *
 * **Memory bounded by recycling.** The worker's WASM memory only grows (see
 * `WasmRenderer`), so past `softLimitMB` the client starts a **spare**
 * worker — its compiler and fonts loaded, the last request rendered once,
 * that render shown to no one — and swaps to it once rendering has been
 * idle for `idleMs`, or at once past `hardLimitMB`. The swap costs one
 * whole render on a warm worker, not a cold start: at 300 lines a cold
 * worker kept the page waiting ~1.5 s every ~50 keystrokes. (The spare
 * holds its own memory meanwhile; a spare started before a font was loaded
 * on demand is dropped, since a worker takes fonts only at start.) The
 * page keeps what it shows until the whole render replaces it.
 *
 * **Never stuck, never out of step.** A diff only applies to the SVG the
 * worker last sent. A listener that throws is reported on its own task and
 * the next request still goes out; a page that could not apply a result
 * (it was not mounted, or the patch failed) calls `resync()`, and the next
 * render is a whole SVG.
 */
export interface Rendered {
  seq: number;
  /** The document this render is of (its request's `docKey`). */
  docKey: string;
  svg: string;
  diff: boolean;
  fields: FieldBox[];
  pages: PageSize[];
  /** The compiler's warnings, and the characters no font the app has can print. */
  warnings: string[];
  /**
   * Some characters print as empty boxes in this render because their font
   * is being loaded (PLAN decision 26): a whole render with it follows.
   */
  loadingFonts: boolean;
  timings: RenderTimings;
  /** When the oldest edit this render includes was made (`performance.now()`). */
  editedAt: number;
}

export interface ExportFile {
  fileName: string;
  bytes: Uint8Array;
}

export interface ExportRequest {
  source: { kind: "draft"; design: Design; data: PageData; images?: readonly ImageFile[] } | { kind: "issued"; sent: Uint8Array<ArrayBuffer> };
  annexes: Array<{ title: string; fileName: string; bytes: Uint8Array<ArrayBuffer> }>;
  language: "en" | "fr";
  mode: "merged" | "separate";
  /** The file name before ".pdf". */
  baseName: string;
}

export interface RenderRequest {
  docKey: string;
  design: Design;
  data: PageData;
  /** The page lost its SVG (remounted): send a whole one. */
  full?: boolean;
  /** Whose Han characters this document's most likely are (`hanPreference`), to pick the font loaded for them. */
  han?: OptionalFontId;
  /** The images the page prints (`PageData.images`' files). Each worker is sent each one once. */
  images?: readonly ImageFile[];
}

/** The part of `Worker` the client uses — a fake one in tests. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<FromRender>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export interface RenderClientOptions {
  fonts?: readonly string[];
  /** The fonts loaded on demand (default: the app's CJK fonts). */
  optionalFonts?: Partial<Record<OptionalFontId, { url: string; family: string }>>;
  softLimitMB?: number;
  hardLimitMB?: number;
  idleMs?: number;
}

export class RenderClient {
  /** Resolves when the first worker is ready, with how long its start took. */
  readonly ready: Promise<Record<string, number>>;
  private readonly createWorker: () => WorkerLike;
  private readonly fonts: readonly string[];
  private readonly optional: Partial<Record<OptionalFontId, { url: string; family: string }>>;
  /** The optional fonts every worker from now on starts with, in fallback order. */
  private loaded: OptionalFontId[] = [];
  /** Those that could not be fetched: not asked for again by this client. */
  private readonly failed = new Set<OptionalFontId>();
  private readonly soft: number;
  private readonly hard: number;
  private readonly idleMs: number;
  private worker!: WorkerLike;
  private workerReady!: Promise<Record<string, number>>;
  private seq = 0;
  private inFlight = false;
  /**
   * The request waiting to go. `editedAt` is when its oldest unanswered
   * edit happened; `restart` marks the whole re-render a recycle queued,
   * which answers no edit of its own, so an edit merged into it brings its
   * own time (otherwise the result would look older than the edit it shows).
   */
  private next: { request: RenderRequest; editedAt: number; restart?: true } | undefined;
  private last: RenderRequest | undefined;
  private readonly listeners = new Set<(r: Rendered) => void>();
  private readonly errorListeners = new Set<(message: string) => void>();
  private readonly pdfs = new Map<number, { resolve: (files: ExportFile[]) => void; reject: (e: Error) => void }>();
  private readonly sentAt = new Map<number, { editedAt: number; docKey: string; han: OptionalFontId | undefined }>();
  private pdfSeq = 0;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Workers that have served the page, the first included. */
  recycled = 0;
  /** The worker that takes over at the next recycle, and the fonts it started with. */
  private spare: { worker: WorkerLike; ready: Promise<Record<string, number>>; fonts: string } | undefined;
  /** The spares' warm-up renders: their results are shown to no one. */
  private readonly warmUps = new Set<number>();
  /** The image paths each worker has been sent: it keeps them, so each goes once. */
  private readonly imagesSent = new WeakMap<WorkerLike, Set<string>>();

  constructor(createWorker: () => WorkerLike, options: RenderClientOptions = {}) {
    this.createWorker = createWorker;
    this.fonts = options.fonts ?? BUNDLED_FONT_URLS;
    this.optional = options.optionalFonts ?? OPTIONAL_FONTS;
    this.soft = options.softLimitMB ?? 256;
    this.hard = options.hardLimitMB ?? 640;
    this.idleMs = options.idleMs ?? 2000;
    this.start();
    this.ready = this.workerReady;
  }

  onRendered(listener: (r: Rendered) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  onError(listener: (message: string) => void): () => void {
    this.errorListeners.add(listener);
    return () => void this.errorListeners.delete(listener);
  }

  /** Asks for `request` to be shown; the newest request wins. */
  render(request: RenderRequest, editedAt = performance.now()): void {
    const oldest = this.next && !this.next.restart ? this.next.editedAt : editedAt;
    // A later request keeps a `full` an earlier one needed.
    const full = request.full || this.next?.request.full;
    this.next = { request: { ...request, ...(full ? { full: true } : {}) }, editedAt: Math.min(oldest, editedAt) };
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    if (!this.inFlight) this.flush();
  }

  /**
   * The page no longer holds what the worker last sent (a result it could
   * not apply): the next render is a whole SVG — now, if none is waiting.
   */
  resync(): void {
    const base = this.next?.request ?? this.last;
    if (!base) return;
    this.next = { request: { ...base, full: true }, editedAt: this.next?.editedAt ?? performance.now() };
    if (!this.inFlight) this.flush();
  }

  /**
   * A document's PDF files to save, made in the worker: a draft laid out
   * now from `design` and its print-mode `data`, from the same layout as the
   * page; an issued document from the PDF stored when it was sent. Annexes
   * are appended, each stamped ("merged"), or given as a second file
   * ("separate").
   */
  files(request: ExportRequest): Promise<ExportFile[]> {
    const id = ++this.pdfSeq;
    const source =
      request.source.kind === "draft"
        ? {
            kind: "draft" as const,
            design: JSON.stringify(request.source.design),
            data: JSON.stringify(request.source.data),
            // All of them: the worker keeps the ones it has.
            images: [...(request.source.images ?? [])],
          }
        : request.source;
    return new Promise((resolve, reject) => {
      this.pdfs.set(id, { resolve, reject });
      void this.workerReady.then(
        () => this.post({ type: "files", id, ...request, source }),
        (err: unknown) => {
          this.pdfs.delete(id);
          reject(err instanceof Error ? err : new Error(String(err)));
        },
      );
    });
  }

  terminate(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.worker.terminate();
    this.spare?.worker.terminate();
    this.spare = undefined;
  }

  private start(): void {
    this.recycled++;
    const { worker, ready } = this.spawn();
    this.worker = worker;
    this.workerReady = ready;
  }

  /** A worker given the current fonts; `ready` resolves once it has started. */
  private spawn(): { worker: WorkerLike; ready: Promise<Record<string, number>> } {
    const worker = this.createWorker();
    let resolveReady!: (t: Record<string, number>) => void;
    let rejectReady!: (e: Error) => void;
    const ready = new Promise<Record<string, number>>((res, rej) => {
      resolveReady = res;
      rejectReady = rej;
    });
    // A start that fails is reported to the error listeners; `ready` rejects too.
    ready.catch(() => {});
    worker.onmessage = (e: MessageEvent<FromRender>) => {
      const m = e.data;
      if (worker !== this.worker) {
        // A spare starting (its warm-up's answer is dropped), or a recycled worker's late message.
        if (m.type === "ready" && worker === this.spare?.worker) resolveReady(m.timings);
        if (m.type === "rendered") this.warmUps.delete(m.seq);
        return;
      }
      if (m.type === "ready") {
        // A font out of reach is not asked for again; the page is told which characters stay unprinted.
        for (const id of this.loaded) if (m.failedFonts.includes(this.optional[id]?.url ?? "")) this.failed.add(id);
        this.loaded = this.loaded.filter((id) => !this.failed.has(id));
        resolveReady(m.timings);
      }
      else if (m.type === "rendered") this.rendered(m);
      else if (m.type === "files") {
        this.pdfs.get(m.id)?.resolve(m.files);
        this.pdfs.delete(m.id);
      } else if (m.id !== undefined) {
        this.pdfs.get(m.id)?.reject(new Error(m.message));
        this.pdfs.delete(m.id);
      } else {
        for (const l of this.errorListeners) l(m.message);
        if (m.seq !== undefined) this.settle();
        else rejectReady(new Error(m.message));
      }
    };
    worker.onerror = (e: ErrorEvent) => {
      if (worker !== this.worker) {
        // A spare that cannot start is dropped: the next recycle starts cold, as before spares.
        if (worker === this.spare?.worker) this.spare = undefined;
        rejectReady(new Error("The spare renderer could not start"));
        return;
      }
      const message = `The page renderer stopped: ${e.message ?? "it could not start"}`;
      for (const l of this.errorListeners) l(message);
      rejectReady(new Error(message));
      // Exports waiting on it would wait for ever.
      for (const p of this.pdfs.values()) p.reject(new Error(message));
      this.pdfs.clear();
    };
    worker.postMessage({
      type: "init",
      fonts: [...this.fonts],
      // Only what the worker's schema names: it refuses a key it does not know.
      optionalFonts: this.loaded.flatMap((id) => {
        const f = this.optional[id];
        return f ? [{ url: f.url, family: f.family }] : [];
      }),
    } satisfies ToRender);
    return { worker, ready };
  }

  /** Starts the spare, and once it is up has it render the page's last request whole — the warm-up. */
  private startSpare(): void {
    if (this.spare || !this.last) return;
    const spare = { ...this.spawn(), fonts: this.loaded.join() };
    this.spare = spare;
    void spare.ready.then(
      () => {
        const last = this.last;
        if (this.spare !== spare || !last) return;
        const seq = ++this.seq;
        this.warmUps.add(seq);
        spare.worker.postMessage({
          type: "render",
          seq,
          docKey: last.docKey,
          design: JSON.stringify(last.design),
          data: JSON.stringify(last.data),
          full: true,
          images: this.unsent(spare.worker, last.images),
        } satisfies ToRender);
      },
      () => {},
    );
  }

  /** A fresh worker; the last request is rendered whole on it. False when it must wait (a PDF is being made). */
  private recycle(): boolean {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (this.pdfs.size > 0) return false; // never under a PDF being made; the next render tries again
    this.worker.terminate();
    for (const seq of this.sentAt.keys()) this.sentAt.delete(seq);
    this.inFlight = false;
    const spare = this.spare;
    this.spare = undefined;
    if (spare && spare.fonts === this.loaded.join()) {
      // Warm: its warm-up (if still running) is answered first and dropped; the page's request follows.
      this.recycled++;
      this.worker = spare.worker;
      this.workerReady = spare.ready;
    } else {
      spare?.worker.terminate();
      this.start();
    }
    if (!this.next && this.last) this.next = { request: this.last, editedAt: performance.now(), restart: true };
    if (this.next) this.next = { ...this.next, request: { ...this.next.request, full: true } };
    void this.workerReady.then(() => {
      if (!this.inFlight) this.flush();
    });
    return true;
  }

  private flush(): void {
    const job = this.next;
    if (!job) return;
    this.next = undefined;
    this.inFlight = true;
    const seq = ++this.seq;
    this.sentAt.set(seq, { editedAt: job.editedAt, docKey: job.request.docKey, han: job.request.han });
    this.last = { ...job.request, full: false };
    const { request } = job;
    const message = {
      type: "render" as const,
      seq,
      docKey: request.docKey,
      design: JSON.stringify(request.design),
      data: JSON.stringify(request.data),
      full: request.full ?? false,
    };
    void this.workerReady.then(
      // The images go with the message to the worker it goes to.
      () => this.post({ ...message, images: this.unsent(this.worker, request.images) }),
      () => this.settle(),
    );
  }

  /** Those of `images` not yet sent to `worker`, now counted as sent. */
  private unsent(worker: WorkerLike, images: readonly ImageFile[] | undefined): ImageFile[] {
    if (!images || images.length === 0) return [];
    let sent = this.imagesSent.get(worker);
    if (!sent) this.imagesSent.set(worker, (sent = new Set()));
    const out = images.filter((i) => !sent.has(i.path));
    for (const i of out) sent.add(i.path);
    return out;
  }

  private rendered(m: Extract<FromRender, { type: "rendered" }>): void {
    if (this.warmUps.delete(m.seq)) return; // a spare's warm-up, answered after it took over
    const sent = this.sentAt.get(m.seq);
    this.sentAt.delete(m.seq);
    // Characters no loaded font has: a font loaded on demand may (CJK). It
    // is given to a fresh worker — the one way a running typst.ts takes a
    // font — which renders this request again, whole; until then the page
    // shows this render, boxes included, without a warning about them.
    const known = new Set<OptionalFontId>([...this.loaded, ...this.failed]);
    const need = fontsToLoad(m.missing, known, sent?.han).filter((id) => this.optional[id] !== undefined);
    const loadingFonts = need.length > 0 && this.pdfs.size === 0;
    const { missing, ...rest } = m;
    const r: Rendered = {
      ...rest,
      warnings: loadingFonts || missing.length === 0 ? m.warnings : [...m.warnings, missingWarning(missing, this.failed.size > 0)],
      loadingFonts,
      editedAt: sent?.editedAt ?? performance.now(),
      docKey: sent?.docKey ?? "",
    };
    for (const l of this.listeners) {
      // One listener's failure must neither stop the others nor leave a
      // render "in flight" for ever (every later request would wait on it).
      try {
        l(r);
      } catch (err) {
        setTimeout(() => {
          throw err;
        }, 0);
      }
    }
    if (loadingFonts) {
      this.loaded = [...this.loaded, ...need];
      this.recycle();
      return;
    }
    if (m.timings.wasmMB > this.hard) {
      this.recycle();
      return;
    }
    if (m.timings.wasmMB > this.soft) this.startSpare();
    if (m.timings.wasmMB > this.soft && !this.idleTimer) {
      this.idleTimer = setTimeout(() => {
        this.idleTimer = undefined;
        if (!this.inFlight && !this.next) this.recycle();
      }, this.idleMs);
    }
    this.settle();
  }

  private settle(): void {
    this.inFlight = false;
    this.flush();
  }

  private post(m: ToRender): void {
    this.worker.postMessage(m);
  }
}

/**
 * What the user is told about characters that print as empty boxes.
 * `fontOutOfReach`: a font loaded on demand could not be fetched, which is
 * the likely reason for CJK text — and the user can do something about it.
 */
export function missingWarning(missing: readonly string[], fontOutOfReach = false): string {
  const chars = missing.slice(0, 12).map((c) => `“${c}”`).join(" ") + (missing.length > 12 ? " …" : "");
  return fontOutOfReach
    ? `Some characters cannot be printed yet: ${chars}. Their font is downloaded the first time it is needed — connect to the internet and reopen this document.`
    : `No font in Inevoice can print ${chars}`;
}

/**
 * Shows a render in `container`: a whole SVG replaces what is there; a diff
 * is parsed off-document and patched in, so every element it only refers to
 * stays where it is — the step that makes an edit cheap.
 *
 * typst.ts's `patchRoot` draws every page right but, when pages are added,
 * can leave the page groups out of document order (`patch.test.ts` found
 * it: 2 pages growing back to 3 put page 3 first). Pages are placed by
 * their transforms, so the pixels are right, but anything reading pages in
 * DOM order is not — so they are put back in order here.
 */
export function applySvg(container: HTMLElement, svg: string, diff: boolean): SVGSVGElement | null {
  const current = container.querySelector("svg");
  if (diff && current) {
    const holder = document.createElement("div");
    holder.innerHTML = svg;
    const next = holder.firstElementChild;
    if (next) patchRoot(current, next as SVGElement);
    orderPages(current);
  } else {
    container.innerHTML = svg;
  }
  return container.querySelector("svg");
}

/** The SVG's page groups, in DOM order. (Children by hand: no `:scope` needed.) */
function pageGroups(svg: Element): SVGGElement[] {
  return [...svg.children].filter((c): c is SVGGElement => c.tagName.toLowerCase() === "g" && c.classList.contains("typst-page"));
}

function pageTop(g: Element): number {
  const m = /translate\(\s*[-\d.]+[ ,]+([-\d.]+)\s*\)/.exec(g.getAttribute("transform") ?? "");
  return m ? Number(m[1]) : 0;
}

function orderPages(svg: Element): void {
  const pages = pageGroups(svg);
  const sorted = [...pages].sort((a, b) => pageTop(a) - pageTop(b));
  if (sorted.every((g, i) => g === pages[i])) return;
  for (const g of sorted) svg.appendChild(g);
}

/**
 * Where each page starts in the shown SVG, pt — read from the page groups'
 * transforms, the displayed truth. (`retrievePagesInfo()` reports every
 * offset as 0.)
 */
export function pageOffsets(svg: SVGSVGElement): number[] {
  return pageGroups(svg).map(pageTop);
}

export type { FieldBox, PageSize, RenderTimings };
