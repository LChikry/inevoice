import { describe, expect, it } from "vitest";
import { MAX_IMAGE_SIDE, imagePlan, imageType } from "./imageImport";

describe("bringing an image in (DS3)", () => {
  it("knows an image by its type, or by its name when the browser gives none", () => {
    expect(imageType({ type: "image/png", name: "x" })).toBe("image/png");
    expect(imageType({ type: "", name: "Logo.SVG" })).toBe("image/svg+xml");
    expect(imageType({ type: "", name: "logo.jpeg" })).toBe("image/jpeg");
    expect(imageType({ type: "application/pdf", name: "logo.pdf" })).toBeUndefined();
    expect(imageType({ type: "image/heic", name: "IMG_1.HEIC" })).toBeUndefined();
  });

  it("keeps a PNG or a JPEG that is small enough as it is", () => {
    expect(imagePlan("image/png", 1200, 400)).toEqual({ do: "keep" });
    expect(imagePlan("image/jpeg", MAX_IMAGE_SIDE, 10)).toEqual({ do: "keep" });
  });

  it("scales a larger one down to 2000 px on its longer side, in its own format", () => {
    expect(imagePlan("image/jpeg", 6000, 4000)).toEqual({ do: "draw", width: 2000, height: 1333, type: "image/jpeg" });
    expect(imagePlan("image/png", 300, 5000)).toEqual({ do: "draw", width: 120, height: 2000, type: "image/png" });
  });

  it("redraws GIF and WebP as PNG, which every renderer reads", () => {
    expect(imagePlan("image/gif", 100, 50)).toEqual({ do: "draw", width: 100, height: 50, type: "image/png" });
    expect(imagePlan("image/webp", 4000, 1000)).toEqual({ do: "draw", width: 2000, height: 500, type: "image/png" });
  });

  it("never draws an image down to nothing", () => {
    expect(imagePlan("image/png", 40000, 3)).toEqual({ do: "draw", width: 2000, height: 1, type: "image/png" });
  });
});
