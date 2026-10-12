import { useEffect, useState } from "react";

export interface Pagination {
  pages: number;
  /** Attach to the sheet element. */
  ref: (node: HTMLElement | null) => void;
}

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
 * Measure flowing content to predict how many A4 pages the PDF will need.
 * Approximate by design — the exported PDF is the source of truth, these
 * boundaries are only a preview (see PLAN risks).
 *
 * With the units right, what is left is honest drift, and it runs one way: a
 * draft sheet is taller than its PDF, because it carries chrome the PDF never
 * draws ("+ field" rows, empty description lines, cite buttons). Measured on
 * the dev fixture's LS-001, whose exported PDF is 2 pages: 2.08 pages as a
 * draft, so a third is drawn; 2.02 with only the "+" rows hidden; 1.75 once it
 * is marked final and the chrome is gone, which shows 2. So the count is right
 * for a final invoice and can be one page high for a draft that ends near a
 * boundary. It is not known to be low.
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
export function usePagination(pageHeightPx: number): Pagination {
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
