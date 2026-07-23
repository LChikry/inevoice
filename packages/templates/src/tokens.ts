/**
 * Design tokens shared by the HTML (editor) and react-pdf render paths.
 * Both implementations of every slot variant must consume these values —
 * never hard-code sizes/colors in a variant.
 *
 * Units: PDF points (pt). A4 = 595.28 × 841.89 pt.
 * The HTML editor renders at CSS px == pt (scaled by canvas zoom).
 */
export const page = {
  width: 595.28,
  height: 841.89,
  margin: { top: 48, right: 48, bottom: 56, left: 48 },
} as const;

export const color = {
  ink: "#111111",
  muted: "#777777",
  faint: "#aaaaaa",
  hairline: "#dddddd",
  paper: "#ffffff",
} as const;

export const font = {
  family: "Inter",
  size: {
    micro: 7, // uppercase letter-spaced labels
    small: 8.5, // secondary text, footer
    body: 10, // table cells, party lines
    heading: 13, // section-ish emphasis
    title: 26, // the word "Invoice"
    balance: 14, // Balance Due amount
  },
  letterSpacing: {
    micro: 0.8, // for uppercase micro-labels
    normal: 0,
  },
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 28,
  xl: 44,
} as const;

export const rule = {
  hairline: 0.5, // pt
} as const;
