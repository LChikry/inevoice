import type { Color, Theme } from "./design";

/**
 * Contrast between a theme's text colours and what they print on, by WCAG
 * 2.2's measure (1.4.3, level AA): 4.5:1 for text, 3:1 for large text —
 * 18 pt, or 14 pt bold. The page is white (a design has no paper colour);
 * the fill is what shaded blocks print behind (zebra rows, a boxed header,
 * a filled group).
 *
 * What prints in which colour is the program's (`typst/program.typ`): ink
 * is the body text; muted, the labels (micro caps), descriptions and
 * footer, small; accent, the title and the balance due (with the rule
 * above it), large while the title is 18 pt or more and the total 14 pt or
 * more (it prints in 700).
 * Hairlines (rule) carry no meaning a reader needs, so they are not held to
 * a ratio.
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

/** The ratio AA asks of `role` in `theme`. */
export function contrastNeeded(theme: Theme, role: ColorRole): number {
  if (role !== "accent") return 4.5;
  return theme.size.title >= 18 && theme.size.total >= 14 ? 3 : 4.5;
}

/**
 * Each text colour of `theme` too faint to read where it prints, in role
 * order (ink, muted, accent), the page before the fill. Empty when the
 * theme meets AA throughout.
 */
export function themeContrast(theme: Theme): ContrastProblem[] {
  const problems: ContrastProblem[] = [];
  const backgrounds = { page: PAGE, fill: theme.color.fill } as const;
  const where: Record<ColorRole, Array<keyof typeof backgrounds>> = {
    ink: ["page", "fill"],
    muted: ["page", "fill"],
    // The title and the balance due print on the page in every design.
    accent: ["page"],
  };
  for (const role of ["ink", "muted", "accent"] as const) {
    const needs = contrastNeeded(theme, role);
    for (const background of where[role]) {
      const ratio = contrastRatio(theme.color[role], backgrounds[background]);
      // Rounded as people quote it: 4.48 is "4.5:1" to no one, so compare unrounded.
      if (ratio < needs) problems.push({ role, background, ratio, needs });
    }
  }
  return problems;
}

/** The backgrounds `role` prints on in `theme`. */
export function backgroundsOf(theme: Theme, role: ColorRole): Color[] {
  return role === "accent" ? [PAGE] : [PAGE, theme.color.fill];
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
