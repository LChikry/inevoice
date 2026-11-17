/**
 * Margins as the theme editor shows them: millimetres, whole ones — what a
 * user measures paper in — over the design's points. A design stores
 * points (18–144); a millimetre typed is stored to the half point, and
 * read back it shows the same millimetre.
 */

const PT_PER_MM = 72 / 25.4;

/** The margin limits a design takes, pt (`MarginsSchema`). */
export const MARGIN_PT = { min: 18, max: 144 } as const;

/** Whole millimetres the editor offers: those whose points the schema takes. */
export const MARGIN_MM = { min: Math.ceil(MARGIN_PT.min / PT_PER_MM), max: Math.floor(MARGIN_PT.max / PT_PER_MM) } as const;

export function ptToMm(pt: number): number {
  return Math.round(pt / PT_PER_MM);
}

/** Points for `mm`, to the half point; `undefined` for text that is not a margin the schema takes. */
export function mmToPt(text: string): number | undefined {
  const mm = Number(text.trim().replace(",", "."));
  if (!Number.isFinite(mm) || text.trim() === "") return undefined;
  const pt = Math.round(mm * PT_PER_MM * 2) / 2;
  return pt >= MARGIN_PT.min && pt <= MARGIN_PT.max ? pt : undefined;
}
