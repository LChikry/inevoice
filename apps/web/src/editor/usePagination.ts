import { useEffect, useRef, useState } from "react";
import type { Invoice } from "@invoice-maker/core";
import { countInvoicePages } from "../pdf/pdfJobs";

export interface Pagination {
  /** How many pages the exported PDF has. */
  pages: number;
  /** Attach to the sheet element. */
  ref: (node: HTMLElement | null) => void;
}

/**
 * How many A4 pages the invoice takes when it is exported.
 *
 * **The answer comes from the PDF renderer**, asked in the background each time
 * the invoice settles (ADR-0011). It used to be worked out from the editor's
 * own layout, and that could not be made right: where a page breaks is decided
 * by react-pdf's rules about which blocks may split and which get pushed whole
 * to the next page, and the editor sheet is a different layout engine drawing a
 * different thing — a draft carries "+ field" rows and empty placeholder lines
 * the PDF never prints. Measured on the dev fixture's LS-001, which exports as
 * 2 pages, the sheet came to 2.08 pages as a draft and 1.75 once final.
 *
 * The measurement is still here, in `useMeasuredPages`, for the two moments the
 * renderer has no answer: the first instant after an invoice opens, and if the
 * renderer fails. Everything else is the renderer's count.
 */
export function usePagination(invoice: Invoice | undefined, pageHeightPx: number): Pagination {
  const measured = useMeasuredPages(pageHeightPx);
  const rendered = useRenderedPages(invoice);
  return { pages: rendered ?? measured.pages, ref: measured.ref };
}

// ── the renderer's count ────────────────────────────────────────────────────

/** Wait for a pause in editing before rendering: a count per keystroke helps nobody. */
const RENDER_DELAY_MS = 300;

/**
 * The last count the renderer gave for each invoice, kept for the session, so
 * that reopening an invoice starts from the truth rather than from the estimate.
 */
const lastRendered = new Map<string, number>();

/** The renderer's page count for this invoice, or `undefined` while there is none. */
function useRenderedPages(invoice: Invoice | undefined): number | undefined {
  const id = invoice?.id;
  const [counted, setCounted] = useState<{ id: string; pages: number | undefined }>();

  // Which invoice is on screen now: an answer for another one is for a sheet
  // that is no longer there.
  const showing = useRef(id);
  showing.current = id;

  useEffect(() => {
    if (!invoice) return;
    const timer = setTimeout(() => {
      countInvoicePages(invoice).then(
        (pages) => {
          // `undefined`: overtaken by a newer edit, whose own count is coming.
          if (pages === undefined) return;
          lastRendered.set(invoice.id, pages);
          if (showing.current === invoice.id) setCounted({ id: invoice.id, pages });
        },
        () => {
          // The render failed. Say "no count" so the measurement shows instead
          // of a number that may no longer be true.
          lastRendered.delete(invoice.id);
          if (showing.current === invoice.id) setCounted({ id: invoice.id, pages: undefined });
        },
      );
    }, RENDER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [invoice]);

  if (id === undefined) return undefined;
  return counted?.id === id ? counted.pages : lastRendered.get(id);
}

// ── the estimate, from the editor's own layout ──────────────────────────────

/**
 * How far past a page boundary content may reach, as a fraction of a page,
 * before it counts as needing another page.
 *
 * It is doing real work, not rounding off a wart: `offsetTop` and
 * `offsetHeight` are integers, so summing five slots accumulates a few px of
 * rounding error, and the division adds float noise on top. Without the slack
 * an invoice that exactly fills a page flickers between N and N+1.
 */
const PAGE_TOLERANCE = 0.02;

/**
 * Estimate the page count by measuring the sheet. A stand-in for the renderer's
 * count, not a rival to it: it treats the sheet as one continuous strip, knows
 * nothing of the PDF's page-break rules, and counts editing chrome as content,
 * so it can be a page high for a draft.
 *
 * Takes a **callback ref** rather than a RefObject on purpose. The editor
 * renders a loading state before the invoice arrives, so the sheet does not
 * exist on the first render; with a `RefObject`, an effect that correctly
 * depends on `[ref, pageHeight]` reads `null`, returns, and never runs again.
 * A callback ref makes the element's arrival the thing the effect depends on.
 *
 * @param pageHeightPx one page, in **CSS pixels** — the unit every DOM
 *   measurement below is in. The page tokens are points; convert with
 *   `tokens.ptToPx`. Passing points here is F21: every count 4/3 too high.
 */
function useMeasuredPages(pageHeightPx: number): Pagination {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [pages, setPages] = useState(1);

  useEffect(() => {
    if (!el) return;

    const measure = () => {
      const kids = (Array.from(el.children) as HTMLElement[]).filter(
        (c) => c.dataset.pageOverlay !== "true",
      );
      if (kids.length === 0) return;

      // The last slot (footer) is pinned to the sheet bottom via marginTop:auto,
      // so its offsetTop tracks the sheet height — using it would feed back into
      // the page count. Measure the flowing slots by position, then add only the
      // footer's own natural height plus the sheet's bottom padding.
      const footer = kids[kids.length - 1]!;
      const flow = kids.slice(0, -1);
      let flowBottom = 0;
      for (const child of flow) {
        flowBottom = Math.max(flowBottom, child.offsetTop + child.offsetHeight);
      }
      const padBottom = parseFloat(getComputedStyle(el).paddingBottom) || 0;
      const total = flowBottom + footer.offsetHeight + padBottom;

      const next = Math.max(1, Math.ceil(total / pageHeightPx - PAGE_TOLERANCE));
      setPages((prev) => (prev === next ? prev : next));
    };

    measure();

    // The effect used to have no dependency array at all, so it tore down and
    // rebuilt every ResizeObserver on every render — i.e. on every keystroke.
    // It observes the children as well as the sheet, so instead of re-running
    // the whole effect to pick up added or removed slots, a MutationObserver
    // keeps the observed set current.
    const ro = new ResizeObserver(measure);
    const observed = new Set<Element>();
    const syncObserved = () => {
      const current = new Set<Element>([el, ...Array.from(el.children)]);
      for (const node of current) {
        if (!observed.has(node)) {
          ro.observe(node);
          observed.add(node);
        }
      }
      for (const node of observed) {
        if (!current.has(node)) {
          ro.unobserve(node);
          observed.delete(node);
        }
      }
    };
    syncObserved();

    const mo = new MutationObserver(() => {
      syncObserved();
      measure();
    });
    mo.observe(el, { childList: true });

    return () => {
      mo.disconnect();
      ro.disconnect();
    };
  }, [el, pageHeightPx]);

  return { pages, ref: setEl };
}
