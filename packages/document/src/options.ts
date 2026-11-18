import type { Color, FontFamily, Theme } from "./design";
import { BASE_THEME } from "./starters";

/**
 * The theme editor's curated choices (DS1): what makes a design easy to
 * change and hard to make ugly. Every pairing is two bundled families that
 * set well together; every tone and accent here meets WCAG AA with every
 * other (`theme.test.ts` holds it). A user may still pick any colour —
 * the editor then checks it (`contrast.ts`).
 */

export interface FontPairing {
  id: string;
  /** What the pairing is for, in a word or two. */
  name: string;
  heading: FontFamily;
  body: FontFamily;
}

export const FONT_PAIRINGS: readonly FontPairing[] = [
  { id: "inter", name: "Modern", heading: "Inter", body: "Inter" },
  { id: "noto", name: "Neutral", heading: "Noto Sans", body: "Noto Sans" },
  { id: "plex", name: "Technical", heading: "IBM Plex Sans", body: "IBM Plex Sans" },
  { id: "editorial", name: "Editorial", heading: "Source Serif 4", body: "Source Sans 3" },
  { id: "serif", name: "Classic serif", heading: "Source Serif 4", body: "Source Serif 4" },
  { id: "elegant", name: "Elegant", heading: "Playfair Display", body: "Source Sans 3" },
];

/** The pairing `theme` is set in, if it is one of the curated ones. */
export function pairingOf(theme: Theme): FontPairing | undefined {
  return FONT_PAIRINGS.find((p) => p.heading === theme.font.heading && p.body === theme.font.body);
}

export type NeutralColors = Omit<Theme["color"], "accent">;

/** Ink, labels, hairlines and fill that belong together. */
export const NEUTRAL_TONES: ReadonlyArray<{ id: string; name: string; colors: NeutralColors }> = [
  { id: "neutral", name: "Neutral", colors: { ink: BASE_THEME.color.ink, muted: BASE_THEME.color.muted, rule: BASE_THEME.color.rule, fill: BASE_THEME.color.fill } },
  { id: "warm", name: "Warm", colors: { ink: "#1f1a17", muted: "#6b6259", rule: "#e3dbd0", fill: "#f6f1e9" } },
  { id: "cool", name: "Cool", colors: { ink: "#0f172a", muted: "#5a6577", rule: "#d8dee8", fill: "#eef2f7" } },
  { id: "soft", name: "Soft", colors: { ink: "#333333", muted: "#6a6a6a", rule: "#e2e2e2", fill: "#f5f5f5" } },
];

/** The tone `theme`'s neutrals are, if they are one of the curated ones. */
export function toneOf(theme: Theme): (typeof NEUTRAL_TONES)[number] | undefined {
  const c = theme.color;
  return NEUTRAL_TONES.find((t) => t.colors.ink === c.ink && t.colors.muted === c.muted && t.colors.rule === c.rule && t.colors.fill === c.fill);
}

/** Accent colours for the title and the balance due: each reads at 4.5:1 or more on white. */
export const ACCENT_SWATCHES: ReadonlyArray<{ name: string; color: Color }> = [
  { name: "Ink", color: "#111111" },
  { name: "Navy", color: "#1f3a68" },
  { name: "Blue", color: "#1d4ed8" },
  { name: "Teal", color: "#0f766e" },
  { name: "Green", color: "#166534" },
  { name: "Ochre", color: "#a16207" },
  { name: "Rust", color: "#c2410c" },
  { name: "Wine", color: "#9f1239" },
  { name: "Magenta", color: "#be185d" },
  { name: "Violet", color: "#6d28d9" },
];

type Margins = { top: number; right: number; bottom: number; left: number };

/** Page margins, pt. "Normal" is the starters'. */
export const MARGIN_PRESETS: ReadonlyArray<{ id: string; name: string; margins: Margins }> = [
  { id: "narrow", name: "Narrow", margins: { top: 36, right: 36, bottom: 40, left: 36 } },
  { id: "normal", name: "Normal", margins: { top: 48, right: 48, bottom: 56, left: 48 } },
  { id: "wide", name: "Wide", margins: { top: 72, right: 72, bottom: 72, left: 72 } },
];

/** The spacing the density slider offers: compact to airy (the schema allows 0.6–1.6). */
export const DENSITY = { min: 0.75, max: 1.3, step: 0.05 } as const;

/**
 * A name for a copy that no live design has yet: "Classic (edited)" (a
 * starter changed) or "Bold (copy)" (duplicated), then "(… 2)", "(… 3)".
 * A copy of a copy keeps one suffix: "Bold (copy)" copied is "Bold (copy 2)".
 */
export function copyName(name: string, taken: readonly string[], word: "edited" | "copy" = "edited"): string {
  const base = name.replace(/ \((edited|copy)( \d+)?\)$/, "").slice(0, 60); // a name is at most 80 characters
  const names = new Set(taken);
  if (!names.has(`${base} (${word})`)) return `${base} (${word})`;
  for (let n = 2; ; n++) if (!names.has(`${base} (${word} ${n})`)) return `${base} (${word} ${n})`;
}
