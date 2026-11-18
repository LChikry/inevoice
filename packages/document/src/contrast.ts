import type { Color, Design, Theme } from "./design";

/**
 * Contrast between a theme's text colours and what they print on, by WCAG
 * 2.2's measure (1.4.3, level AA): 4.5:1 for text, 3:1 for large text —
 * 18 pt, or 14 pt bold. The page is white (a design has no paper colour);
 * the fill is what shaded blocks print behind (banded rows, a shaded header,
 * a shaded section).
 *
 * What prints in which colour is the program's (`typst/program.typ`): ink
 * is the body text; muted, the labels (micro caps), descriptions and
 * footer, small; accent, the title and the balance due (with the rule
 * above it), large while the title is 18 pt or more and the total 14 pt or
 * more (it prints in 700).
 * Hairlines (rule) carry no meaning a reader needs, so they are not held to
 * a ratio.
 *
 * A design's layout (DS2) widens where the accent prints: a header or an
 * amount due filled with it prints white text on it — the same ratio as
 * the accent on the white page, but the header's labels are small, so a
 * filled header asks 4.5:1 of the accent; and an amount due or a title on
 * the shading puts accent text on the fill. `accentUse` reads that from
 * the design; the functions below take it.
 */

const PAGE = "#ffffff";

export type ColorRole = "ink" | "muted" | "accent";

export interface ContrastProblem {
  role: ColorRole;
  background: "page" | "fill";
  /** The ratio now, x:1. */
  ratio: number;
  /** The least ratio AA asks for this text. */
  needs: number;
}

/** WCAG's relative luminance of `#rrggbb`. */
function luminance(color: Color): number {
  const channel = (i: number) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The contrast ratio of two colours, 1 to 21, whichever is lighter. */
export function contrastRatio(a: Color, b: Color): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Where a design prints the accent beyond the title and the amount due on the page. */
export interface AccentUse {
  /** Small text on it: the items header filled with the accent (its labels white). */
  smallOn: boolean;
  /** Accent text on the shading: a shaded amount due, a title or totals in a shaded section. */
  onFill: boolean;
}

const NO_USE: AccentUse = { smallOn: false, onFill: false };

/**
 * Where `design` puts the accent, read from its sections: the items header
 * filled with it, an amount due on a band, and any block whose own style
 * (DS2's per-block override) sets text in it — small unless it keeps the
 * title's size.
 */
export function accentUse(design: Design): AccentUse {
  const use = { smallOn: false, onFill: false };
  for (const s of design.sections) {
    if (s.hidden) continue;
    for (const c of s.columns) for (const b of c.blocks) {
      if (b.hidden) continue;
      // The text each block prints, as (colour, size) roles: the title is
      // in the accent at the title's size unless its style says otherwise;
      // any other block is in the accent only when its style says so.
      const runs: Array<[string | undefined, string]> =
        b.kind === "title"
          ? [[b.style?.color ?? "accent", b.style?.size ?? "title"]]
          : [
              ["style" in b ? b.style?.color : undefined, ("style" in b ? b.style?.size : undefined) ?? "body"],
              [b.kind === "party" ? b.lineStyle?.color : undefined, (b.kind === "party" ? b.lineStyle?.size : undefined) ?? "body"],
            ];
      const inAccent = runs.some(([color]) => color === "accent");
      const small = runs.some(([color, size]) => color === "accent" && size !== "title");
      if (b.kind === "items" && b.header === "accent") use.smallOn = true;
      if (b.kind === "totals" && b.due === "shaded") use.onFill = true;
      if (inAccent && small) use.smallOn = true;
      if (s.shaded && (inAccent || (b.kind === "totals" && b.due !== "accent"))) use.onFill = true;
    }
  }
  return use;
}

/** The ratio AA asks of `role` in `theme`. */
export function contrastNeeded(theme: Theme, role: ColorRole, use: AccentUse = NO_USE): number {
  if (role !== "accent" || use.smallOn) return 4.5;
  return theme.size.title >= 18 && theme.size.total >= 14 ? 3 : 4.5;
}

/**
 * Each text colour of `theme` too faint to read where it prints, in role
 * order (ink, muted, accent), the page before the fill. Empty when the
 * theme meets AA throughout.
 */
export function themeContrast(theme: Theme, use: AccentUse = NO_USE): ContrastProblem[] {
  const problems: ContrastProblem[] = [];
  const backgrounds = { page: PAGE, fill: theme.color.fill } as const;
  const where: Record<ColorRole, Array<keyof typeof backgrounds>> = {
    ink: ["page", "fill"],
    muted: ["page", "fill"],
    // The title and the balance due print on the page (or white on the accent: the same ratio).
    accent: use.onFill ? ["page", "fill"] : ["page"],
  };
  for (const role of ["ink", "muted", "accent"] as const) {
    const needs = contrastNeeded(theme, role, use);
    for (const background of where[role]) {
      const ratio = contrastRatio(theme.color[role], backgrounds[background]);
      // Rounded as people quote it: 4.48 is "4.5:1" to no one, so compare unrounded.
      if (ratio < needs) problems.push({ role, background, ratio, needs });
    }
  }
  return problems;
}

/** Every text colour of `design` too faint where its layout prints it. */
export function designContrast(design: Design): ContrastProblem[] {
  return themeContrast(design.theme, accentUse(design));
}

/** The backgrounds `role` prints on in `theme`. */
export function backgroundsOf(theme: Theme, role: ColorRole, use: AccentUse = NO_USE): Color[] {
  return role === "accent" && !use.onFill ? [PAGE] : [PAGE, theme.color.fill];
}

const hex = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");

/** `color` mixed with `toward` by `t` (0: unchanged, 1: `toward`). */
function mix(color: Color, toward: 0 | 255, t: number): Color {
  const ch = (i: number) => parseInt(color.slice(i, i + 2), 16);
  return `#${[1, 3, 5].map((i) => hex(ch(i) + (toward - ch(i)) * t)).join("")}`;
}

/**
 * The colour nearest `color` that reaches `needs` against every one of
 * `backgrounds`: mixed with black — or, where black cannot get there (a
 * dark fill), with white — just enough, so its hue stays. `color` itself
 * when it passes already; black or white when nothing between does.
 */
export function fixContrast(color: Color, backgrounds: readonly Color[], needs: number): Color {
  const passes = (c: Color) => backgrounds.every((b) => contrastRatio(c, b) >= needs);
  if (passes(color)) return color;
  for (const toward of [0, 255] as const) {
    if (!passes(mix(color, toward, 1))) continue;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (passes(mix(color, toward, mid))) hi = mid;
      else lo = mid;
    }
    return mix(color, toward, hi);
  }
  return contrastRatio("#000000", backgrounds[0] ?? PAGE) >= contrastRatio("#ffffff", backgrounds[0] ?? PAGE) ? "#000000" : "#ffffff";
}
