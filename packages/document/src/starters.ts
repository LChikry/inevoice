import { DESIGN_VERSION, type Block, type Design, type Section, type Theme } from "./design";

/**
 * The starter designs, as data. `classic` and `columns` reproduce v2's two
 * presets (header/A + parties/A, and header/B + parties/B, each with
 * items/A, totals/A, footer/A) with v2's tokens: A4 margins 48/48/56/48 pt,
 * Inter, ink #111, muted #777 (now #6e6e6e: DS1, for contrast), hairlines #ddd, 7/8.5/10/13/26/14 pt.
 *
 * Their ids are stable names stored on documents (`designId`): never rename
 * one. A gallery adds designs; it never changes these in place — a change
 * restyles every draft that uses them (issued documents keep their
 * snapshot).
 */

export const BASE_THEME: Theme = {
  font: { body: "Inter", heading: "Inter" },
  color: {
    ink: "#111111",
    // v2's #777777 read 4.48:1 on white, just under WCAG AA's 4.5:1 for
    // the small labels it prints; #6e6e6e reads 5.1:1, and 4.6:1 on the fill.
    muted: "#6e6e6e",
    accent: "#111111",
    rule: "#dddddd",
    fill: "#f4f4f2",
  },
  size: { micro: 7, small: 8.5, body: 10, heading: 13, title: 26, total: 14 },
  density: 1,
  radius: 0,
};

const MARGINS = { top: 48, right: 48, bottom: 56, left: 48 };

/** A section with the starters' defaults: one column, flowing, no line or shading. */
function section(id: string, blocks: Block[], more: Partial<Omit<Section, "id">> = {}): Section {
  return {
    id,
    space: 0,
    push: false,
    divider: "none",
    shaded: false,
    padding: 0,
    keepTogether: false,
    columns: [{ width: "1fr", blocks }],
    gap: 16,
    stack: 6,
    align: "top",
    ...more,
  };
}

const ITEMS: Section = section("items", [
  {
    kind: "items",
    columns: ["item", "qty", "unitPrice", "tax", "custom:*", "amount"],
    rows: "lines",
    header: "none",
    descriptions: true,
  },
], { space: 44 });

/**
 * totals/A, then footer/A: the thank-you line, payment details under a
 * hairline, footer text, the annexes under a hairline — kept on one page and
 * pushed to its foot.
 */
const FOOTER: Section[] = [
  section("totals", [{ kind: "totals", align: "right", width: 220, due: "none" }], { space: 28 }),
  section("notes", [{ kind: "notes" }], { space: 28 }),
  section(
    "footer",
    [
      { kind: "thankYou", style: { size: "body" } },
      { kind: "payment", layout: "grid", columns: 3 },
      { kind: "footerText" },
      { kind: "annexes" },
    ],
    { space: 44, push: true, keepTogether: true, stack: 16 },
  ),
];

export const CLASSIC: Design = {
  version: DESIGN_VERSION,
  id: "classic",
  name: "Classic",
  theme: BASE_THEME,
  margins: MARGINS,
  pageFooter: { pageNumbers: true },
  sections: [
    // header/A: the title, and the meta table on the right.
    {
      ...section("header", []),
      columns: [
        { width: "1fr", blocks: [{ kind: "title" }] },
        { width: 190, blocks: [{ kind: "meta", rows: ["number", "issueDate", "dueDate", "terms", "credits"], layout: "table", align: "right" }] },
      ],
    },
    // parties/A: Bill to | From, under a hairline.
    {
      ...section("parties", [], { space: 44, divider: "rule", padding: 16, gap: 44 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "party", party: "buyer", label: true, emphasis: "plain", style: { weight: 600 } }] },
        { width: "1fr", blocks: [{ kind: "party", party: "seller", label: true, emphasis: "plain", style: { weight: 600 } }] },
      ],
    },
    ITEMS,
    ...FOOTER,
  ],
};

export const COLUMNS: Design = {
  version: DESIGN_VERSION,
  id: "columns",
  name: "Columns",
  theme: BASE_THEME,
  margins: MARGINS,
  pageFooter: { pageNumbers: true },
  sections: [
    // header/B: the sender top left; the title and number stacked top right.
    {
      ...section("header", [], { gap: 44, stack: 8 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "party", party: "seller", label: false, emphasis: "name", style: { size: "heading", weight: 700 } }] },
        {
          width: 200,
          blocks: [
            { kind: "title", style: { weight: 700 }, align: "right" },
            { kind: "meta", rows: ["number", "credits"], layout: "values", align: "right", style: { size: "heading", weight: 600 } },
          ],
        },
      ],
    },
    // parties/B: details | From | Bill to, under a hairline.
    {
      ...section("parties", [], { space: 44, divider: "rule", padding: 16, gap: 28 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "meta", rows: ["issueDate", "dueDate", "terms"], layout: "stacked", align: "left" }] },
        { width: "1fr", blocks: [{ kind: "party", party: "seller", label: true, emphasis: "name" }] },
        { width: "1fr", blocks: [{ kind: "party", party: "buyer", label: true, emphasis: "name" }] },
      ],
    },
    ITEMS,
    ...FOOTER,
  ],
};

// ── DS4's gallery ────────────────────────────────────────────────────────────
// Each differs from the others in more than a colour: fonts, header and
// parties, the table's and the amount due's bands, spacing (render.test.ts
// holds it). Every one keeps the footer's order, so a payment block and
// annexes are where readers look for them.

const items = (more: Partial<Extract<Block, { kind: "items" }>> = {}, space = 44): Section =>
  section("items", [{ kind: "items", columns: ["item", "qty", "unitPrice", "tax", "custom:*", "amount"], rows: "lines", header: "none", descriptions: true, ...more }], { space });

const footer = (
  totals: Partial<Extract<Block, { kind: "totals" }>>,
  more: { thankYou?: Extract<Block, { kind: "thankYou" }>["style"]; payment?: Extract<Block, { kind: "payment" }>; stack?: number; space?: number } = {},
): Section[] => [
  section("totals", [{ kind: "totals", align: "right", width: 220, due: "none", ...totals }], { space: 28 }),
  section("notes", [{ kind: "notes" }], { space: 28 }),
  section(
    "footer",
    [
      { kind: "thankYou", style: more.thankYou ?? { size: "body" } },
      more.payment ?? { kind: "payment", layout: "grid", columns: 3 },
      { kind: "footerText" },
      { kind: "annexes" },
    ],
    { space: more.space ?? 44, push: true, keepTogether: true, stack: more.stack ?? 16 },
  ),
];

/** Bold: a large, heavy title; the table's header and the amount due on the accent. */
export const BOLD: Design = {
  version: DESIGN_VERSION,
  id: "bold",
  name: "Bold",
  theme: { ...BASE_THEME, color: { ...BASE_THEME.color, accent: "#1d4ed8" }, size: { ...BASE_THEME.size, heading: 14, title: 36, total: 16 }, radius: 4 },
  margins: MARGINS,
  pageFooter: { pageNumbers: true },
  sections: [
    {
      ...section("header", [], { gap: 28, align: "bottom" }),
      columns: [
        { width: "1fr", blocks: [{ kind: "title", style: { weight: 700, color: "ink" } }] },
        { width: 200, blocks: [{ kind: "meta", rows: ["number", "issueDate", "dueDate", "terms", "credits"], layout: "table", align: "right" }] },
      ],
    },
    {
      ...section("parties", [], { space: 36, gap: 44 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "party", party: "buyer", label: true, emphasis: "name", style: { size: "heading", weight: 700 } }] },
        { width: "1fr", blocks: [{ kind: "party", party: "seller", label: true, emphasis: "name", style: { weight: 700 } }] },
      ],
    },
    items({ header: "accent" }, 36),
    ...footer({ due: "accent", width: 240 }),
  ],
};

/** Minimal: wide margins, a quiet title, no lines but the table's, nothing filled. */
export const MINIMAL: Design = {
  version: DESIGN_VERSION,
  id: "minimal",
  name: "Minimal",
  theme: {
    font: { heading: "Noto Sans", body: "Noto Sans" },
    color: { ink: "#333333", muted: "#6a6a6a", accent: "#333333", rule: "#e2e2e2", fill: "#f5f5f5" },
    size: { micro: 7, small: 8, body: 9.5, heading: 12, title: 18, total: 13 },
    density: 1.1,
    radius: 0,
  },
  margins: { top: 64, right: 64, bottom: 64, left: 64 },
  pageFooter: { pageNumbers: true },
  sections: [
    {
      ...section("header", [], { gap: 28 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "party", party: "seller", label: false, emphasis: "name", style: { weight: 600 } }] },
        { width: "1fr", blocks: [{ kind: "title", style: { weight: 400 }, align: "right" }, { kind: "meta", rows: ["number", "credits"], layout: "values", align: "right" }] },
      ],
    },
    {
      ...section("parties", [], { space: 40, gap: 28 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "party", party: "buyer", label: true, emphasis: "plain", style: { weight: 600 } }] },
        { width: "1fr", blocks: [{ kind: "meta", rows: ["issueDate", "dueDate", "terms"], layout: "table", align: "right" }] },
      ],
    },
    items({}, 40),
    ...footer({ width: 200 }, { payment: { kind: "payment", layout: "grid", columns: 3 }, stack: 12, space: 36 }),
  ],
};

/** Colourful: a tinted header card, the table's header in teal, banded rows, the amount due on teal. */
export const COLOURFUL: Design = {
  version: DESIGN_VERSION,
  id: "colourful",
  name: "Colourful",
  theme: {
    font: { heading: "IBM Plex Sans", body: "IBM Plex Sans" },
    color: { ink: "#10302c", muted: "#4a5f5b", accent: "#0f766e", rule: "#cfe3df", fill: "#e8f3f1" },
    size: { micro: 7, small: 8.5, body: 9.5, heading: 13, title: 28, total: 14 },
    density: 1,
    radius: 8,
  },
  margins: { top: 40, right: 44, bottom: 52, left: 44 },
  pageFooter: { pageNumbers: true },
  sections: [
    {
      ...section("header", [], { shaded: true, padding: 18, gap: 28, align: "bottom" }),
      columns: [
        { width: "1fr", blocks: [{ kind: "title", style: { weight: 700 } }, { kind: "party", party: "seller", label: false, emphasis: "name", style: { weight: 600 } }] },
        { width: 200, blocks: [{ kind: "meta", rows: ["number", "issueDate", "dueDate", "terms", "credits"], layout: "table", align: "right" }] },
      ],
    },
    {
      ...section("parties", [], { space: 28, gap: 28 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "party", party: "buyer", label: true, emphasis: "name", style: { size: "heading", weight: 600, color: "accent" } }] },
        { width: "1fr", blocks: [{ kind: "payment", layout: "list", columns: 1 }] },
      ],
    },
    items({ header: "accent", rows: "banded" }, 28),
    section("totals", [{ kind: "totals", align: "right", width: 230, due: "accent" }], { space: 20 }),
    section("notes", [{ kind: "notes" }], { space: 28 }),
    section("footer", [{ kind: "thankYou", style: { size: "heading", color: "accent", weight: 600 } }, { kind: "footerText" }, { kind: "annexes" }], {
      space: 40,
      push: true,
      keepTogether: true,
      stack: 12,
    }),
  ],
};

/** Letterhead: the business set as a letter's head — logo and name, an accent rule under them — in a serif. */
export const LETTERHEAD: Design = {
  version: DESIGN_VERSION,
  id: "letterhead",
  name: "Letterhead",
  theme: {
    font: { heading: "Source Serif 4", body: "Source Serif 4" },
    color: { ink: "#1f1a17", muted: "#6b6259", accent: "#1f3a68", rule: "#e3dbd0", fill: "#f6f1e9" },
    size: { micro: 7, small: 8.5, body: 10, heading: 13, title: 22, total: 14 },
    density: 1,
    radius: 2,
  },
  margins: { top: 56, right: 60, bottom: 60, left: 60 },
  pageFooter: { pageNumbers: true },
  sections: [
    {
      ...section("letterhead", [], { gap: 28, align: "bottom" }),
      columns: [
        { width: "1fr", blocks: [{ kind: "image", source: "logo", width: 110 }, { kind: "party", party: "seller", label: false, emphasis: "name", style: { size: "heading", weight: 700, color: "accent" } }] },
        { width: 180, blocks: [{ kind: "title", style: { weight: 600 }, align: "right" }, { kind: "meta", rows: ["number", "credits"], layout: "values", align: "right", style: { weight: 600 } }] },
      ],
    },
    {
      ...section("parties", [], { space: 20, divider: "accent", padding: 20, gap: 44 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "party", party: "buyer", label: true, emphasis: "plain", style: { weight: 600 } }] },
        { width: "1fr", blocks: [{ kind: "meta", rows: ["issueDate", "dueDate", "terms"], layout: "table", align: "right" }] },
      ],
    },
    items({ header: "shaded" }, 36),
    ...footer({ due: "shaded" }),
  ],
};

/** Compact: small type, tight spacing and narrow margins — the most lines on a page. */
export const COMPACT: Design = {
  version: DESIGN_VERSION,
  id: "compact",
  name: "Compact",
  theme: {
    font: { heading: "Inter", body: "Inter" },
    color: { ink: "#0f172a", muted: "#5a6577", accent: "#0f172a", rule: "#d8dee8", fill: "#eef2f7" },
    size: { micro: 6, small: 7.5, body: 8.5, heading: 11, title: 18, total: 12 },
    density: 0.75,
    radius: 2,
  },
  margins: { top: 36, right: 36, bottom: 40, left: 36 },
  pageFooter: { pageNumbers: true },
  sections: [
    {
      ...section("header", [], { gap: 24, stack: 6 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "title", style: { weight: 700 } }, { kind: "meta", rows: ["number", "issueDate", "dueDate", "terms", "credits"], layout: "table", align: "left" }] },
        { width: "1fr", blocks: [{ kind: "party", party: "seller", label: true, emphasis: "plain", style: { weight: 600 } }] },
        { width: "1fr", blocks: [{ kind: "party", party: "buyer", label: true, emphasis: "plain", style: { weight: 600 } }] },
      ],
    },
    items({ header: "shaded", rows: "banded" }, 28),
    ...footer({ due: "shaded", width: 200 }, { payment: { kind: "payment", layout: "grid", columns: 4 }, stack: 10, space: 28 }),
  ],
};

/** Creative: a centred display title in Playfair, the parties side by side on a soft card, the amount due on violet. */
export const CREATIVE: Design = {
  version: DESIGN_VERSION,
  id: "creative",
  name: "Creative",
  theme: {
    font: { heading: "Playfair Display", body: "Source Sans 3" },
    color: { ink: "#1f1a2e", muted: "#5e5872", accent: "#6d28d9", rule: "#e4e0ef", fill: "#f4f1fb" },
    size: { micro: 7, small: 8.5, body: 10, heading: 13, title: 40, total: 15 },
    density: 1.05,
    radius: 10,
  },
  margins: MARGINS,
  pageFooter: { pageNumbers: true },
  sections: [
    section("header", [
      { kind: "title", style: { weight: 700 }, align: "center" },
      { kind: "meta", rows: ["number", "credits"], layout: "values", align: "center", style: { size: "small", color: "muted", caps: true } },
    ], { stack: 4 }),
    {
      ...section("parties", [], { space: 32, shaded: true, padding: 18, gap: 24 }),
      columns: [
        { width: "1fr", blocks: [{ kind: "party", party: "seller", label: true, emphasis: "name", style: { weight: 600 } }] },
        { width: "1fr", blocks: [{ kind: "party", party: "buyer", label: true, emphasis: "name", style: { weight: 600 } }] },
        { width: "1fr", blocks: [{ kind: "meta", rows: ["issueDate", "dueDate", "terms"], layout: "stacked", align: "left" }] },
      ],
    },
    items({ rows: "banded" }, 32),
    ...footer({ due: "accent", width: 240 }, { thankYou: { size: "heading", color: "accent", font: "heading", weight: 600 } }),
  ],
};

/**
 * The starter designs, in the gallery's order. Append only: a document
 * stores its design's id (`STARTER_DESIGN_IDS` in design.ts lists them).
 */
export const STARTER_DESIGNS: readonly Design[] = [CLASSIC, COLUMNS, BOLD, MINIMAL, COLOURFUL, LETTERHEAD, COMPACT, CREATIVE];

/** A starter design by id, or `classic` for an id this build does not know. */
export function starterDesign(id: string): Design {
  return STARTER_DESIGNS.find((d) => d.id === id) ?? CLASSIC;
}
