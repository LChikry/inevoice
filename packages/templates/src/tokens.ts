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

/** Printable width between the left and right margins. */
export const contentWidth = page.width - page.margin.left - page.margin.right;

/**
 * items/A table geometry. The item column flexes; the numeric columns are
 * fixed. Both render paths read these — they used to be a CSS grid template in
 * the HTML variant and a separate object of pt widths in the react-pdf one,
 * which is how they drifted.
 */
export const itemsTable = {
  col: {
    qty: 40,
    price: 70,
    tax: 40,
    amount: 75,
  },
  /** Vertical padding: header row, then body rows. */
  padY: {
    head: 5,
    row: 7,
  },
} as const;

/**
 * footer/A payment block: a three-up grid of bank fields.
 *
 * react-pdf has no CSS grid, so its implementation wraps a flex row and needs
 * an explicit column width. Deriving it here — rather than eyeballing a
 * percentage — is what keeps the two paths at the same column count and gap.
 */
const bankColumns = 3;
const bankColumnGap = space.lg;
export const bankGrid = {
  columns: bankColumns,
  rowGap: space.sm,
  columnGap: bankColumnGap,
  /** Floored so rounding can never spill the third column onto its own row. */
  columnWidth: Math.floor(
    (contentWidth - bankColumnGap * (bankColumns - 1)) / bankColumns,
  ),
} as const;
