import type { Design, FieldMap, PageData } from "@inevoice/document";
import { applySvg, pageOffsets, type FieldBox, type ImageFile, type OptionalFontId, type PageSize } from "@inevoice/render";
import "@inevoice/render/base.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRenderClient } from "../render";
import {
  anchoredScroll,
  clampScale,
  GUTTER,
  loadView,
  PX_PER_PT,
  saveView,
  scaleFor,
  stepZoom,
  type Zoom,
} from "./zoom";

/**
 * The **Page view**'s canvas (task PV1): the document as real pages, from
 * the render module — what is drawn is what the PDF prints. Zoom (fit width,
 * fit page, 50–200 %, Ctrl/Cmd + wheel or pinch, Ctrl/Cmd + = − 0) keeps the
 * point under the cursor where it is; a strip of page tiles jumps to a page;
 * zoom and scroll position are kept per document. Every page is drawn —
 * typst.ts 0.7's windowed rendering left the page out of step with its
 * diffs, and without it an edit's diff still carries only what changed —
 * so scrolling never asks for a render.
 *
 * Above the pages lies a layer of field boxes, one per editable value, where
 * the page reported it; the editor (PV2) is given the box to lay its input
 * over.
 */

export interface Layout {
  fields: FieldBox[];
  pages: PageSize[];
  /** Where each page starts, pt from the top of the document. */
  offsets: number[];
  /** CSS px per pt at the current zoom. */
  k: number;
  /** The page's left edge in the canvas, px. */
  left: number;
}

export interface PageCanvasProps {
  documentId: string;
  design: Design;
  data: PageData;
  fieldMap: FieldMap;
  /** Shown over the pages: the field layer, the editor. Given the layout. */
  overlay?: (layout: Layout) => ReactNode;
  /** Whose Han characters the document's most likely are: picks the font loaded for them. */
  han?: OptionalFontId;
  /** Characters no font can print, compiler warnings: the caller shows them. */
  onWarnings?: (warnings: string[]) => void;
  /** The canvas's toolbar slot, for zoom controls. */
  toolbar?: (zoom: ZoomControls) => ReactNode;
  /** The image files `data.images` names (DS3). */
  images?: readonly ImageFile[];
}

export interface ZoomControls {
  scale: number;
  zoom: Zoom;
  setZoom: (zoom: Zoom) => void;
  pages: number;
  /** The page in the middle of the screen: read it with `useCurrentPage`, which alone re-renders as it changes. */
  currentPage: PageStore;
  goToPage: (page: number) => void;
}

export function PageCanvas({ documentId, design, data, han, overlay, onWarnings, toolbar, images }: PageCanvasProps) {
  const client = useRenderClient();
  const scrollRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const saved = useMemo(() => loadView(documentId), [documentId]);
  const [zoom, setZoomState] = useState<Zoom>(saved?.zoom ?? { mode: "fitWidth" });
  const [viewport, setViewport] = useState({ w: 1000, h: 800 });
  const [rendered, setRendered] = useState<{ fields: FieldBox[]; pages: PageSize[]; offsets: number[] } | undefined>();
  const [error, setError] = useState<string | undefined>();
  const restored = useRef(false);
  const first = useRef(true);

  const page0 = rendered?.pages[0] ?? { width: data.paper === "us-letter" ? 612 : 595.28, height: data.paper === "us-letter" ? 792 : 841.89 };
  const scale = scaleFor(zoom, page0.width, page0.height, viewport.w, viewport.h);
  const k = scale * PX_PER_PT;
  const kRef = useRef(k);
  kRef.current = k;
  const docHeightPt = rendered
    ? (rendered.offsets[rendered.offsets.length - 1] ?? 0) + (rendered.pages[rendered.pages.length - 1]?.height ?? 0)
    : page0.height;
  const left = Math.max(GUTTER, (viewport.w - page0.width * k) / 2);

  /** Where the scroller is, as its events last said: `cullPages` reads this, never the DOM. */
  const scrollAt = useRef({ top: 0, height: 800 });

  // The viewport's size: the fits depend on it.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      scrollAt.current = { top: el.scrollTop, height: el.clientHeight };
      setViewport({ w: el.clientWidth, h: el.clientHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /**
   * Pages more than a screen away are drawn hidden (`visibility`): the
   * browser does not paint them, and a long document's tens of thousands of
   * SVG nodes otherwise cost work on every change elsewhere on the screen
   * (measured: a 1,000-line document beside the Sheet view, 58 ms a frame
   * against 17). Only an attribute changes, never the structure, so the
   * renderer's diffs stay exact (decision 23); a patch resets it, and
   * `onRendered` sets it again.
   *
   * **Nothing here reads layout.** This runs right after a patch, when
   * every page has just lost its `visibility`: a read (`scrollTop`,
   * `clientHeight`) laid the whole document out with all pages visible,
   * and hiding them again repainted it — at 300 lines a 59 ms forced
   * layout and a ~130 ms repaint per keystroke (measured 2026-11-16: edit
   * → pixels 402 ms, 148 ms without the read). So the scroll position and
   * the viewport's height come from `scrollAt`, kept by the scroll and
   * resize events; with no read between the patch and this, the browser
   * only ever sees the pages as they were. (Hiding by a stylesheet rule a
   * patch cannot touch was tried: each change of the rule restyled the
   * whole document, and scrolling fell from 112 to 106 fps.)
   */
  const cullPages = useCallback(() => {
    const svg = stageRef.current?.querySelector("svg");
    if (!svg) return;
    const k = kRef.current;
    const { top: scrollTop, height } = scrollAt.current;
    const top = (scrollTop - height) / k;
    const bottom = (scrollTop + 2 * height) / k;
    for (const g of svg.children) {
      if (!g.classList.contains("typst-page")) continue;
      const y = Number(/translate\(\s*[-\d.]+[ ,]+([-\d.]+)/.exec(g.getAttribute("transform") ?? "")?.[1] ?? 0);
      const h = Number(g.getAttribute("data-page-height") ?? 0);
      const near = y + h >= top && y <= bottom;
      const want = near ? "" : "hidden";
      const style = (g as SVGGElement).style;
      if (style.visibility !== want) style.visibility = want;
    }
  }, []);

  const request = useCallback(
    (full = false) =>
      client.render({ docKey: documentId, design, data, ...(han ? { han } : {}), ...(images ? { images } : {}), ...(full ? { full: true } : {}) }),
    [client, documentId, design, data, han, images],
  );

  // Every change of the document or design is laid out again (latest only).
  useEffect(() => {
    request(first.current);
    first.current = false;
  }, [request]);

  // What the renderer sends is shown here.
  useEffect(() => {
    const off = client.onRendered((r) => {
      // The render client is the app's one: a result of another document
      // (just left) is not this page's to show.
      if (r.docKey !== documentId) return;
      const stage = stageRef.current;
      if (!stage) {
        client.resync();
        return;
      }
      let svg: SVGSVGElement | null;
      try {
        svg = applySvg(stage, r.svg, r.diff);
      } catch (err) {
        // The page no longer holds what the diff was made against: draw it
        // whole. Said in the console, since the page heals itself.
        console.warn("[page] a render could not be patched in; drawing the page whole", err);
        client.resync();
        return;
      }
      if (!svg) return;
      sizeSvg(svg, kRef.current);
      setRendered({ fields: r.fields, pages: r.pages, offsets: pageOffsets(svg) });
      // A patch resets the page groups' attributes: hide the far ones again.
      cullPages();
      setError(undefined);
      onWarnings?.(r.warnings);
    });
    const offErr = client.onError((m) => setError(m));
    return () => {
      off();
      offErr();
    };
  }, [client, documentId, onWarnings]);

  // A zoom or a resize changes what is near the screen.
  useEffect(() => cullPages(), [k, viewport]); // eslint-disable-line react-hooks/exhaustive-deps

  // The SVG is drawn in pt; its CSS size sets the zoom — from its own
  // viewBox, so one unit is exactly `k` px. typst.ts rounds the viewBox up
  // to whole points (596 × 11788 for 14 A4 pages of 595.28 × 841.89): sized
  // from the exact page size instead, the browser shrank the drawing to fit
  // and centred it, and the field boxes drifted from their text by up to
  // ~10 px at the ends of a 300-line document (owner, 2026-11-16).
  //
  // A patch rewrites the root's attributes, `style` included, so the size
  // is set again in the same task as every patch (`onRendered`): left to
  // this effect, which runs after React's re-render — a later task — the
  // browser painted a frame of the page at its intrinsic size, smaller and
  // to the left, on every keystroke (the owner's recording, 2026-11-16).
  useLayoutEffect(() => {
    const svg = stageRef.current?.querySelector("svg");
    if (svg) sizeSvg(svg, k);
  }, [k, rendered]);

  // Where the reader was: restored once the first render has its height.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || restored.current || !rendered) return;
    restored.current = true;
    if (saved) {
      el.scrollTop = saved.at * docHeightPt * k;
      scrollAt.current = { top: el.scrollTop, height: el.clientHeight };
      cullPages();
    }
  }, [rendered, saved, docHeightPt, k]);

  const persist = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    saveView(documentId, { zoom, at: el.scrollTop / Math.max(1, docHeightPt * kRef.current) });
  }, [documentId, zoom, docHeightPt]);

  // Not state: a page boundary crossed while scrolling must not re-render
  // the canvas and its thousands of field boxes — only what shows the page.
  const currentPage = useMemo(() => createPageStore(), []);
  const setCurrentPage = currentPage.set;
  const persistTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Leaving within the pause after a scroll: keep where the reader was, now
  // (a layout cleanup: it runs while the scroller is still there to read).
  const persistRef = useRef(persist);
  persistRef.current = persist;
  useLayoutEffect(
    () => () => {
      if (persistTimer.current !== undefined) {
        clearTimeout(persistTimer.current);
        persistRef.current();
      }
    },
    [],
  );
  const cullFrame = useRef(0);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    scrollAt.current = { top: el.scrollTop, height: el.clientHeight };
    if (!rendered) return;
    const middle = (el.scrollTop + el.clientHeight / 2) / kRef.current;
    let p = 1;
    rendered.offsets.forEach((o, i) => {
      if (middle >= o) p = i + 1;
    });
    setCurrentPage(p);
    if (!cullFrame.current) {
      cullFrame.current = requestAnimationFrame(() => {
        cullFrame.current = 0;
        cullPages();
      });
    }
    // Where the reader is, kept once scrolling pauses (not on every event).
    clearTimeout(persistTimer.current);
    persistTimer.current = setTimeout(() => {
      persistTimer.current = undefined;
      persist();
    }, 300);
  };

  /** A new zoom, keeping the document point under `anchor` (px in the viewport) fixed. */
  const setZoom = useCallback(
    (next: Zoom, anchor?: { x: number; y: number }) => {
      const el = scrollRef.current;
      const from = kRef.current;
      const to = scaleFor(next, page0.width, page0.height, viewport.w, viewport.h) * PX_PER_PT;
      setZoomState(next);
      if (el) {
        const a = anchor ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 };
        const leftFrom = Math.max(GUTTER, (viewport.w - page0.width * from) / 2);
        const leftTo = Math.max(GUTTER, (viewport.w - page0.width * to) / 2);
        // Positions relative to the paper's top-left, which moves with the zoom.
        const pos = anchoredScroll({ left: el.scrollLeft - leftFrom, top: el.scrollTop - GUTTER }, a, from, to);
        requestAnimationFrame(() => {
          el.scrollLeft = pos.left + leftTo;
          el.scrollTop = pos.top + GUTTER;
        });
      }
    },
    [page0.width, page0.height, viewport],
  );

  // Ctrl/Cmd + wheel (and a trackpad's pinch, which arrives as one) zooms at the cursor.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.01);
      const next = clampScale((kRef.current / PX_PER_PT) * factor);
      setZoom({ mode: "scale", scale: next }, { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setZoom]);

  // Ctrl/Cmd + = − 0: the page's zoom, not the browser's.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        setZoom({ mode: "scale", scale: stepZoom(kRef.current / PX_PER_PT, 1) });
      } else if (e.key === "-") {
        e.preventDefault();
        setZoom({ mode: "scale", scale: stepZoom(kRef.current / PX_PER_PT, -1) });
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom({ mode: "fitWidth" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setZoom]);

  useEffect(() => persist(), [zoom, persist]);

  const goToPage = (page: number) => {
    const el = scrollRef.current;
    const o = rendered?.offsets[page - 1];
    if (el && o !== undefined) el.scrollTo({ top: o * kRef.current, behavior: "smooth" });
  };

  const layout: Layout | undefined = rendered && { ...rendered, k, left };
  const controls: ZoomControls = {
    scale,
    zoom,
    setZoom: (z) => setZoom(z),
    pages: rendered?.pages.length ?? 0,
    currentPage,
    goToPage,
  };

  return (
    <div className="pv-canvas">
      {toolbar?.(controls)}
      <div className="pv-body">
        {rendered && rendered.pages.length > 1 ? (
          <nav className="pv-thumbs" aria-label="Pages" ref={(nav) => currentPage.bindThumbs(nav)}>
            {rendered.pages.map((p, i) => (
              <button
                key={i}
                type="button"
                className="pv-thumb"
                data-page={i + 1}
                style={{ aspectRatio: `${p.width} / ${p.height}` }}
                onClick={() => goToPage(i + 1)}
              >
                <span>{i + 1}</span>
              </button>
            ))}
          </nav>
        ) : null}
        <div className="pv-scroll" ref={scrollRef} onScroll={onScroll} tabIndex={-1}>
          <div className="pv-sheet" style={{ height: docHeightPt * k + 2 * GUTTER, width: Math.max(viewport.w, page0.width * k + 2 * GUTTER) }}>
            <div className="pv-paper" style={{ left, top: GUTTER, width: page0.width * k, height: docHeightPt * k }}>
              <div className="pv-stage" ref={stageRef} aria-hidden="true" />
              {/* Gaps between pages, drawn over the boundaries (the margins there are blank). */}
              {rendered?.offsets.slice(1).map((o, i) => (
                <div key={i} className="pv-gap" style={{ top: o * k - 6 }} aria-hidden="true" />
              ))}
              {layout ? overlay?.(layout) : null}
            </div>
          </div>
          {error ? (
            <div className="pv-error" role="alert">
              The page could not be drawn: {error}
            </div>
          ) : !rendered ? (
            <p className="pv-loading">Laying out the pages…</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The current page, outside React state: set while scrolling, read by what shows it. */
export interface PageStore {
  get(): number;
  set(page: number): void;
  subscribe(listener: () => void): () => void;
  /** The thumbnail strip: its current page is marked without re-rendering it. */
  bindThumbs(nav: HTMLElement | null): void;
}

function createPageStore(): PageStore {
  let page = 1;
  let nav: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  const mark = () => {
    if (!nav) return;
    for (const b of nav.querySelectorAll<HTMLElement>("[data-page]")) {
      if (Number(b.dataset["page"]) === page) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
  };
  return {
    get: () => page,
    set(next) {
      if (next === page) return;
      page = next;
      mark();
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    bindThumbs(el) {
      nav = el;
      mark();
    },
  };
}

/** The page in the middle of the screen, re-rendering only its reader. */
export function useCurrentPage(store: PageStore): number {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** Sizes the page's SVG for `k` px per pt, from its own viewBox (see where it is called). */
function sizeSvg(svg: SVGSVGElement, k: number): void {
  const vb = svg.viewBox.baseVal;
  if (!vb || !(vb.width > 0) || !(vb.height > 0)) return;
  const width = `${vb.width * k}px`;
  const height = `${vb.height * k}px`;
  if (svg.style.width !== width) svg.style.width = width;
  if (svg.style.height !== height) svg.style.height = height;
}
