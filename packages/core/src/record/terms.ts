import { z } from "zod";

export const TERMS_PRESETS = ["receipt", "net15", "net30", "net45"] as const;
export type TermsPreset = (typeof TERMS_PRESETS)[number];

/**
 * Payment terms: due on receipt, Net 15 / 30 / 45, or the user's own wording
 * (`text: ""` is "custom, nothing typed yet"). Picking a preset sets the due
 * date from the issue date; both dates stay independently editable, so the
 * terms never stand in for the due date.
 */
export type Terms = { kind: "preset"; preset: TermsPreset } | { kind: "custom"; text: string };

export const TermsSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("preset"), preset: z.enum(TERMS_PRESETS) }),
  z.strictObject({ kind: z.literal("custom"), text: z.string() }),
]);
