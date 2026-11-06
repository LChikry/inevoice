import { describe, expect, it } from "vitest";
import { anchoredScroll, scaleFor, stepZoom } from "./zoom";

describe("zoom", () => {
  it("fits an A4 page's width or the whole page", () => {
    // A4 is 595.28 pt: 793.7 px at 100 %.
    expect(scaleFor({ mode: "fitWidth" }, 595.28, 841.89, 793.7 + 64, 600)).toBe(1);
    expect(scaleFor({ mode: "fitPage" }, 595.28, 841.89, 2000, 1122.5 / 2 + 64)).toBe(0.5);
    expect(scaleFor({ mode: "scale", scale: 3 }, 595.28, 841.89, 100, 100)).toBe(2);
  });

  it("steps through the zoom levels", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(2, 1)).toBe(2);
    expect(stepZoom(0.5, -1)).toBe(0.5);
  });

  it("keeps the point under the cursor fixed", () => {
    // At scale 1, the point 300 px into the document sits under the cursor at y = 100.
    const next = anchoredScroll({ left: 0, top: 200 }, { x: 0, y: 100 }, 1, 2);
    // At scale 2 that point is 600 px in; with the cursor still at 100 the scroll is 500.
    expect(next.top).toBe(500);
  });
});
