/// <reference path="./assets.d.ts" />
import type { Design, PageData } from "@inevoice/document";
import { patchRoot } from "@myriaddreamin/typst.ts/dist/esm/render/svg/patch.mjs";
import { BUNDLED_FONT_URLS } from "./fonts";
import type { FieldBox, FromRender, PageSize, Rect, RenderTimings, ToRender } from "./protocol";

/**
 * The page's side of the render worker.
 *
 * **Latest only.** While a render is in flight, newer requests replace each
 * other and only the newest is sent when it returns: typing faster than
 * Typst lays out never builds a queue. Each result says when the oldest edit
 * it shows was made, so edit → pixels is measured from the keystroke.
 *
 * **Memory bounded by recycling.** The worker's WASM memory only grows (see
 * `WasmRenderer`), so past `softLimitMB` the client starts a fresh worker
 * once rendering has been idle for `idleMs`, and past `hardLimitMB` at
 * once. The new worker renders the last request whole; the page keeps what
 * it shows until that replaces it.
 */
export interface Rendered {
  seq: number;
  svg: string;
  diff: boolean;
  fields: FieldBox[];
  pages: PageSize[];
  warnings: string[];
  timings: RenderTimings;
  /** When the oldest edit this render includes was made (`performance.now()`). */
  editedAt: number;
}

export interface RenderRequest {
  docKey: string;
  design: Design;
  data: PageData;
  window: Rect | null;
  /** The page lost its SVG (remounted): send a whole one. */
  full?: boolean;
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
  softLimitMB?: number;
  hardLimitMB?: number;
  idleMs?: number;
}

export class RenderClient {
  /** Resolves when the first worker is ready, with how long its start took. */
  readonly ready: Promise<Record<string, number>>;
  private readonly createWorker: () => WorkerLike;
  private readonly fonts: readonly string[];
  private readonly soft: number;
  private readonly hard: number;
  private readonly idleMs: number;
  private worker!: WorkerLike;
  private workerReady!: Promise<Record<string, number>>;
  private seq = 0;
  private inFlight = false;
  private next: { request: RenderRequest; editedAt: number } | undefined;
  private last: RenderRequest | undefined;
  private readonly listeners = new Set<(r: Rendered) => void>();
  private readonly errorListeners = new Set<(message: string) => void>();
  private readonly pdfs = new Map<number, { resolve: (b: Uint8Array) => void; reject: (e: Error) => void }>();
  private readonly sentAt = new Map<number, number>();
  private pdfSeq = 0;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Workers started, the first included. */
  recycled = 0;

  constructor(createWorker: () => WorkerLike, options: RenderClientOptions = {}) {
    this.createWorker = createWorker;
    this.fonts = options.fonts ?? BUNDLED_FONT_URLS;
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
    const oldest = this.next?.editedAt ?? editedAt;
    // A later request keeps a `full` an earlier one needed.
    const full = request.full || this.next?.request.full;
    this.next = { request: { ...request, ...(full ? { full: true } : {}) }, editedAt: Math.min(oldest, editedAt) };
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
    if (!this.inFlight) this.flush();
  }

  /** The PDF of a design and record view (print mode), from the same layout as the page. */
  pdf(design: Design, data: PageData): Promise<Uint8Array> {
    const id = ++this.pdfSeq;
    return new Promise((resolve, reject) => {
      this.pdfs.set(id, { resolve, reject });
      void this.workerReady.then(() =>
        this.post({ type: "pdf", id, design: JSON.stringify(design), data: JSON.stringify(data) }),
      );
    });
  }

  terminate(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.worker.terminate();
  }

  private start(): void {
    this.recycled++;
    const worker = this.createWorker();
    this.worker = worker;
    let resolveReady!: (t: Record<string, number>) => void;
    let rejectReady!: (e: Error) => void;
    this.workerReady = new Promise((res, rej) => {
      resolveReady = res;
      rejectReady = rej;
    });
    // A start that fails is reported to the error listeners; `ready` rejects too.
    this.workerReady.catch(() => {});
    worker.onmessage = (e: MessageEvent<FromRender>) => {
      if (worker !== this.worker) return; // a recycled worker's late message
      const m = e.data;
      if (m.type === "ready") resolveReady(m.timings);
      else if (m.type === "rendered") this.rendered(m);
      else if (m.type === "pdf") {
        this.pdfs.get(m.id)?.resolve(m.bytes);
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
      const message = `The page renderer stopped: ${e.message}`;
      for (const l of this.errorListeners) l(message);
      rejectReady(new Error(message));
    };
    worker.postMessage({ type: "init", fonts: [...this.fonts] } satisfies ToRender);
  }

  /** A fresh worker; the last request is rendered whole on it. */
  private recycle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    if (this.pdfs.size > 0) return; // never under a PDF being made; the next render tries again
    this.worker.terminate();
    for (const seq of this.sentAt.keys()) this.sentAt.delete(seq);
    this.inFlight = false;
    this.start();
    if (!this.next && this.last) this.next = { request: this.last, editedAt: performance.now() };
    if (this.next) this.next = { ...this.next, request: { ...this.next.request, full: true } };
    void this.workerReady.then(() => {
      if (!this.inFlight) this.flush();
    });
  }

  private flush(): void {
    const job = this.next;
    if (!job) return;
    this.next = undefined;
    this.inFlight = true;
    const seq = ++this.seq;
    this.sentAt.set(seq, job.editedAt);
    this.last = { ...job.request, full: false };
    const { request } = job;
    const message: ToRender = {
      type: "render",
      seq,
      docKey: request.docKey,
      design: JSON.stringify(request.design),
      data: JSON.stringify(request.data),
      window: request.window,
      full: request.full ?? false,
    };
    void this.workerReady.then(
      () => this.post(message),
      () => this.settle(),
    );
  }

  private rendered(m: Extract<FromRender, { type: "rendered" }>): void {
    const editedAt = this.sentAt.get(m.seq) ?? performance.now();
    this.sentAt.delete(m.seq);
    const r: Rendered = { ...m, editedAt };
    for (const l of this.listeners) l(r);
    if (m.timings.wasmMB > this.hard) {
      this.recycle();
      return;
    }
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
 * Shows a render in `container`: a whole SVG replaces what is there; a diff
 * is parsed off-document and patched in, so every element it only refers to
 * stays where it is — the step that makes an edit cheap.
 */
export function applySvg(container: HTMLElement, svg: string, diff: boolean): SVGSVGElement | null {
  const current = container.querySelector("svg");
  if (diff && current) {
    const holder = document.createElement("div");
    holder.innerHTML = svg;
    const next = holder.firstElementChild;
    if (next) patchRoot(current, next as SVGElement);
  } else {
    container.innerHTML = svg;
  }
  return container.querySelector("svg");
}

/**
 * Where each page starts in the shown SVG, pt — read from the page groups'
 * transforms, the displayed truth. (`retrievePagesInfo()` reports every
 * offset as 0.)
 */
export function pageOffsets(svg: SVGSVGElement): number[] {
  return [...svg.querySelectorAll<SVGGElement>(":scope > g.typst-page")].map((g) => {
    const m = /translate\(\s*[-\d.]+[ ,]+([-\d.]+)\s*\)/.exec(g.getAttribute("transform") ?? "");
    return m ? Number(m[1]) : 0;
  });
}

export type { FieldBox, PageSize, Rect, RenderTimings };
