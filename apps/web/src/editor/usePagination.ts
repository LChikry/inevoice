import { useEffect, useState, type RefObject } from "react";

/**
 * Measure flowing content to predict how many A4 pages the PDF will need.
 * Approximate by design — the exported PDF is the source of truth, these
 * boundaries are only a preview (see PLAN risks).
 */
export function usePagination(
  contentRef: RefObject<HTMLElement | null>,
  pageHeightPt: number,
): number {
  const [pages, setPages] = useState(1);

  useEffect(() => {
    const el = contentRef.current;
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

      const next = Math.max(1, Math.ceil(total / pageHeightPt - 0.02));
      setPages((prev) => (prev === next ? prev : next));
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  });

  return pages;
}
