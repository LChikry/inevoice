import { describe, expect, it } from "vitest";
import { firstPageSvg } from "./galleryPreview";

describe("a gallery preview: the first page of a whole render", () => {
  it("cuts the root to the first page, leaving the rest as it was", () => {
    const svg = `<?xml?><svg class="typst-doc" viewBox="0 0 595.28 1691.78" width="595.28" height="1691.78" xmlns="http://www.w3.org/2000/svg"><g/><svg viewBox="0 0 1 1"/></svg>`;
    expect(firstPageSvg(svg, { width: 595.28, height: 841.89 })).toBe(
      `<?xml?><svg class="typst-doc" viewBox="0 0 595.28 841.89" width="595.28" height="841.89" xmlns="http://www.w3.org/2000/svg"><g/><svg viewBox="0 0 1 1"/></svg>`,
    );
  });

  it("leaves what is not an SVG alone", () => {
    expect(firstPageSvg("nothing", { width: 1, height: 1 })).toBe("nothing");
  });
});
