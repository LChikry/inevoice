import type { Design, FieldMap, PageData } from "@inevoice/document";
import { applySvg, pageOffsets, type FieldBox, type PageSize } from "@inevoice/render";
import "@inevoice/render/base.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  /** Characters no font can print, compiler warnings: the caller shows them. */
  onWarnings?: (warnings: string[]) => void;
  /** The canvas's toolbar slot, for zoom controls. */
  toolbar?: (zoom: ZoomControls) => ReactNode;
}

export interface ZoomControls {
  scale: number;
  zoom: Zoom;
  setZoom: (zoom: Zoom) => void;
  pages: number;
  currentPage: number;
  goToPage: (page: number) => void;
}

export function PageCanvas({ documentId, design, data, overlay, onWarnings, toolbar }: PageCanvasProps) {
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

  // The viewport's size: the fits depend on it.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setViewport({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const request = useCallback(
    (full = false) => client.render({ docKey: documentId, design, data, ...(full ? { full: true } : {}) }),
    [client, documentId, design, data],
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
      setRendered({ fields: r.fields, pages: r.pages, offsets: pageOffsets(svg) });
      setError(undefined);
      onWarnings?.(r.warnings);
    });
    const offErr = client.onError((m) => setError(m));
    return () => {
      off();
      offErr();
    };
  }, [client, documentId, onWarnings]);

  // The SVG is drawn in pt; its CSS size sets the zoom.
  useLayoutEffect(() => {
    const svg = stageRef.current?.querySelector("svg");
    if (svg) {
      svg.style.width = `${page0.width * k}px`;
      svg.style.height = `${docHeightPt * k}px`;
    }
  }, [k, page0.width, docHeightPt, rendered]);

  // Where the reader was: restored once the first render has its height.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || restored.current || !rendered) return;
    restored.current = true;
    if (saved) el.scrollTop = saved.at * docHeightPt * k;
  }, [rendered, saved, docHeightPt, k]);

  const persist = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    saveView(documentId, { zoom, at: el.scrollTop / Math.max(1, docHeightPt * kRef.current) });
  }, [documentId, zoom, docHeightPt]);

  const [currentPage, setCurrentPage] = useState(1);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || !rendered) return;
    const middle = (el.scrollTop + el.clientHeight / 2) / kRef.current;
    let p = 1;
    rendered.offsets.forEach((o, i) => {
      if (middle >= o) p = i + 1;
    });
    setCurrentPage(p);
    persist();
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
          <nav className="pv-thumbs" aria-label="Pages">
            {rendered.pages.map((p, i) => (
              <button
                key={i}
                type="button"
                className="pv-thumb"
                aria-current={currentPage === i + 1 ? "page" : undefined}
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
