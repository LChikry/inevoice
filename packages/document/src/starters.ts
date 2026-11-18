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

export const STARTER_DESIGNS: readonly Design[] = [CLASSIC, COLUMNS];

/** A starter design by id, or `classic` for an id this build does not know. */
export function starterDesign(id: string): Design {
  return STARTER_DESIGNS.find((d) => d.id === id) ?? CLASSIC;
}
