import { describe, expect, it } from "vitest";
import { MARGIN_PRESETS } from "@inevoice/document";
import { MARGIN_MM, mmToPt, ptToMm } from "./designUnits";

describe("margins in millimetres", () => {
  it("reads every whole millimetre offered back as the same millimetre", () => {
    for (let mm = MARGIN_MM.min; mm <= MARGIN_MM.max; mm++) {
      const pt = mmToPt(String(mm));
      expect(pt, `${mm} mm`).toBeDefined();
      expect(ptToMm(pt!)).toBe(mm);
    }
  });

  it("shows the presets in round millimetres", () => {
    expect(MARGIN_PRESETS.map((p) => ptToMm(p.margins.left))).toEqual([13, 17, 25]);
  });

  it("refuses what is not a margin a design takes, and reads a decimal comma", () => {
    expect(mmToPt("")).toBeUndefined();
    expect(mmToPt("abc")).toBeUndefined();
    expect(mmToPt("2")).toBeUndefined();
    expect(mmToPt("80")).toBeUndefined();
    expect(mmToPt("12,5")).toBe(35.5);
  });
});
