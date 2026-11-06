/**
 * The Page view's zoom: fit the page's width, fit a whole page, or a fixed
 * scale from 50 % to 200 %. 100 % is the paper's size at 96 dpi (a CSS
 * inch), so an A4 page is 794 px wide.
 *
 * Kept per document in this browser (a per-viewer convenience): reopening a
 * document shows it as it was left, scroll position included.
 */
export type Zoom = { mode: "fitWidth" } | { mode: "fitPage" } | { mode: "scale"; scale: number };

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 2;
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;
/** CSS pixels per point at 100 %. */
export const PX_PER_PT = 96 / 72;
/** Room around the page, CSS px. */
export const GUTTER = 32;

export function clampScale(s: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(s * 100) / 100));
}

/** The scale `zoom` means for a page of `pageW` × `pageH` pt in a viewport of `viewW` × `viewH` px. */
export function scaleFor(zoom: Zoom, pageW: number, pageH: number, viewW: number, viewH: number): number {
  if (zoom.mode === "scale") return clampScale(zoom.scale);
  const byWidth = (viewW - 2 * GUTTER) / (pageW * PX_PER_PT);
  if (zoom.mode === "fitWidth") return clampScale(Math.min(byWidth, 1.5));
  const byHeight = (viewH - 2 * GUTTER) / (pageH * PX_PER_PT);
  return clampScale(Math.min(byWidth, byHeight));
}

/** The next step in or out from `scale`. */
export function stepZoom(scale: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((s) => s > scale + 0.001) ?? MAX_SCALE;
  return [...ZOOM_STEPS].reverse().find((s) => s < scale - 0.001) ?? MIN_SCALE;
}

/**
 * The scroll position that keeps the document point under `anchor` (px from
 * the viewport's top-left) where it is when the scale goes from `from` to `to`.
 */
export function anchoredScroll(
  scroll: { left: number; top: number },
  anchor: { x: number; y: number },
  from: number,
  to: number,
  originX = 0,
): { left: number; top: number } {
  const ratio = to / from;
  return {
    left: (scroll.left + anchor.x - originX) * ratio - anchor.x + originX,
    top: (scroll.top + anchor.y) * ratio - anchor.y,
  };
}

interface Saved {
  zoom: Zoom;
  /** Scroll position as a fraction of the document's height, so it survives a zoom change. */
  at: number;
}

const key = (documentId: string) => `inevoice.page.${documentId}`;

export function loadView(documentId: string): Saved | undefined {
  try {
    const raw = localStorage.getItem(key(documentId));
    if (!raw) return undefined;
    const v = JSON.parse(raw) as Saved;
    if (typeof v?.at !== "number" || typeof v?.zoom?.mode !== "string") return undefined;
    return v;
  } catch {
    return undefined;
  }
}

export function saveView(documentId: string, saved: Saved): void {
  try {
    localStorage.setItem(key(documentId), JSON.stringify(saved));
  } catch {
    // No storage (private mode, blocked): the view just opens at the top.
  }
}
