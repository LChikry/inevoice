import {
  AssetHashSchema,
  ClockStampSchema,
  DesignIdSchema,
  IdSchema,
  IsoDateTimeSchema,
  RESERVED_KEYS,
  type ClockStamp,
  type DesignId,
} from "@inevoice/core";
import { z } from "zod";

/**
 * The **design**: how a document looks, as data — a theme (fonts, colours,
 * sizes, spacing) and its sections — rows of one to three columns of blocks
 * bound to the record (DS2). Starter designs
 * ship as data (`starters.ts`); a user's designs are the same shape.
 *
 * Every value is typed — a colour is a `#rrggbb`, a size a number in a range,
 * a font one of the bundled families — so no design, whoever wrote it, can
 * carry Typst markup: the program that lays it out (`typst/program.typ`)
 * reads the design as JSON and never evaluates a string from it.
 *
 * Versioned: an issued record freezes the design it was rendered with
 * (`DesignSnapshot`), so a design must load as long as records hold it. A
 * change to this shape bumps `DESIGN_VERSION` and, from the first public
 * alpha on, reads the older one. Version 2 (DS2) replaced version 1's tree
 * of blocks with sections; no data from before it was kept (alpha).
 */
export const DESIGN_VERSION = 2;

/** A colour: `#rrggbb`, lower case, one spelling per colour. */
const ColorSchema = z.string().regex(/^#[0-9a-f]{6}$/, { error: "A colour is #rrggbb, lower case" });
export type Color = string;

/**
 * Font families the app bundles (OFL), as Typst knows them — each in four
 * weights, 400 to 700, so no style asks for a weight its family lacks. The
 * renderer falls back to Noto for scripts they lack. Stored in designs and
 * frozen in issued records: append, never rename or remove (ARCHITECTURE 29).
 */
export const FONT_FAMILIES = [
  "Inter",
  "Noto Sans",
  "Source Serif 4",
  "Source Sans 3",
  "Playfair Display",
  "IBM Plex Sans",
] as const;
export type FontFamily = (typeof FONT_FAMILIES)[number];

const pt = (min: number, max: number) => z.number().min(min).max(max);

export const ThemeSchema = z.strictObject({
  font: z.strictObject({ body: z.enum(FONT_FAMILIES), heading: z.enum(FONT_FAMILIES) }),
  color: z.strictObject({
    /** Body text. */
    ink: ColorSchema,
    /** Labels and secondary text. */
    muted: ColorSchema,
    /** Headings, the title, the balance due. */
    accent: ColorSchema,
    /** Hairlines. */
    rule: ColorSchema,
    /** Fills behind shaded blocks. */
    fill: ColorSchema,
  }),
  size: z.strictObject({
    micro: pt(5, 10),
    small: pt(6, 12),
    body: pt(7, 14),
    heading: pt(9, 24),
    title: pt(14, 48),
    total: pt(9, 28),
  }),
  /** Multiplies every gap between blocks: 0.75 compact, 1 normal, 1.3 airy. */
  density: z.number().min(0.6).max(1.6),
  /** Corner radius of boxes, pt. */
  radius: pt(0, 12),
});
export type Theme = z.infer<typeof ThemeSchema>;

export const MarginsSchema = z.strictObject({
  top: pt(18, 144),
  right: pt(18, 144),
  bottom: pt(18, 144),
  left: pt(18, 144),
});

const AlignSchema = z.enum(["left", "center", "right"]);

/** A run of text's look, within the theme: which size, weight and colour role. */
const TextStyleSchema = z.strictObject({
  size: z.enum(["micro", "small", "body", "heading", "title", "total"]).optional(),
  weight: z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700)]).optional(),
  color: z.enum(["ink", "muted", "accent"]).optional(),
  /** Upper case, letter-spaced: the micro-label look. */
  caps: z.boolean().optional(),
  font: z.enum(["body", "heading"]).optional(),
});
export type TextStyle = z.infer<typeof TextStyleSchema>;

/**
 * A column of the items table. `custom:<id>` is one custom column of the
 * document; `custom:*` is every custom column it prints, in order (SV2) —
 * what a starter design, which cannot know a document's columns, lists.
 */
const ItemColumnSchema = z.union([
  z.enum(["item", "qty", "unit", "unitPrice", "tax", "amount"]),
  z.string().regex(/^custom:([A-Za-z0-9_-]{1,64}|\*)$/),
]);

/** The meta rows a header shows. */
const MetaRowSchema = z.enum(["number", "issueDate", "dueDate", "terms", "credits"]);

/** A column's width in a section: a share of what is left (`"1fr"`) or points. */
const WidthSchema = z.union([z.string().regex(/^[1-9][0-9]?fr$/), pt(10, 600)]);
export type Width = z.infer<typeof WidthSchema>;

/** Kept off the page, settings and place kept: what "hide" sets. Absent: shown. */
const HiddenSchema = z.literal(true).exactOptional();

/**
 * How a band prints behind something: not at all, in the theme's shading,
 * or in the accent — whose text then prints white (`contrast.ts` holds the
 * accent to 4.5:1 against white once a design fills with it).
 */
const BandSchema = z.enum(["none", "shaded", "accent"]);
export type Band = z.infer<typeof BandSchema>;

export type Align = z.infer<typeof AlignSchema>;
export type ItemColumn = z.infer<typeof ItemColumnSchema>;
export type MetaRow = z.infer<typeof MetaRowSchema>;

/**
 * A leaf of the layout: one thing bound to the record. Blocks sit in a
 * section's columns, one under another; they hold no blocks themselves
 * (DS2: a layout a user rearranges is rows of columns, nothing deeper).
 */
export const BlockSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("title"), hidden: HiddenSchema, style: TextStyleSchema.optional(), align: AlignSchema.optional() }),
  z.strictObject({
    kind: z.literal("meta"),
    hidden: HiddenSchema,
    rows: z.array(MetaRowSchema).min(1),
    /** `table`: label beside value; `stacked`: label above; `values`: the values alone. */
    layout: z.enum(["table", "stacked", "values"]),
    align: AlignSchema.optional(),
    style: TextStyleSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("party"),
    hidden: HiddenSchema,
    party: z.enum(["seller", "buyer"]),
    label: z.boolean(),
    emphasis: z.enum(["name", "plain"]),
    /** The name's look; `lineStyle`, the other lines'. */
    style: TextStyleSchema.optional(),
    lineStyle: TextStyleSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("items"),
    hidden: HiddenSchema,
    columns: z.array(ItemColumnSchema).min(1),
    /** Rows parted by hairlines, or banded in the shading. */
    rows: z.enum(["lines", "banded"]),
    /** The header row: plain over a hairline, shaded, or filled with the accent. */
    header: BandSchema,
    descriptions: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("totals"),
    hidden: HiddenSchema,
    align: z.enum(["left", "right"]),
    width: pt(120, 520),
    /** The amount due's row: under an accent rule, or on a shaded or accent band. */
    due: BandSchema,
  }),
  z.strictObject({ kind: z.literal("payment"), hidden: HiddenSchema, layout: z.enum(["grid", "list"]), columns: z.int().min(1).max(4) }),
  z.strictObject({ kind: z.literal("notes"), hidden: HiddenSchema }),
  z.strictObject({ kind: z.literal("thankYou"), hidden: HiddenSchema, style: TextStyleSchema.optional() }),
  z.strictObject({ kind: z.literal("footerText"), hidden: HiddenSchema }),
  z.strictObject({ kind: z.literal("annexes"), hidden: HiddenSchema }),
  z.strictObject({
    kind: z.literal("text"),
    hidden: HiddenSchema,
    // Text the design itself prints (a heading), per language: { en, fr }.
    text: z.record(z.enum(["en", "fr"]), z.string().max(200)),
    style: TextStyleSchema.optional(),
    align: AlignSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("image"),
    hidden: HiddenSchema,
    /**
     * The business's logo or signature — each business's own, so a design
     * (a starter too) prints the user's — or a picture this design holds,
     * named by `asset`. Issuing turns the first two into pictures.
     */
    source: z.enum(["logo", "signature", "picture"]),
    asset: AssetHashSchema.exactOptional(),
    /** Its width, pt; its height follows the image. Never wider than its column. */
    width: pt(16, 300),
    align: AlignSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("qr"),
    hidden: HiddenSchema,
    /**
     * `transfer`: the EPC QR for a SEPA transfer of the amount due (euros,
     * an IBAN); `link`: the document's payment link, printed beneath it.
     */
    payload: z.enum(["transfer", "link"]),
    /** Its side, pt, quiet zone included. */
    size: pt(56, 200),
    /** The transfer QR's line beneath ("Scan to pay by bank transfer"). */
    caption: z.boolean(),
    align: AlignSchema.optional(),
  }),
]);
export type Block = z.infer<typeof BlockSchema>;
export type BlockKind = Block["kind"];

/**
 * A row of the page: one to three columns of blocks, side by side. The page
 * is its sections, top to bottom; they flow, and break across pages where
 * they must (unless `keepTogether`).
 */
export const SectionSchema = z.strictObject({
  /** Stable within its design: how an edit names the section it changes. */
  id: IdSchema,
  hidden: HiddenSchema,
  /** Room above, pt, times the theme's density. It collapses at the top of a page. */
  space: pt(0, 120),
  /** Takes the room left on the page, so this section and those after it sit at its foot. */
  push: z.boolean(),
  /** A line above: none, a hairline, or one in the accent. */
  divider: z.enum(["none", "rule", "accent"]),
  /** On the theme's shading, with rounded corners when the theme has them. */
  shaded: z.boolean(),
  /** Inside the section: under the divider, or all round when shaded, pt. */
  padding: pt(0, 40),
  /** Never split across two pages. */
  keepTogether: z.boolean(),
  columns: z.array(z.strictObject({ width: WidthSchema, blocks: z.array(BlockSchema) })).min(1).max(3),
  /** Between columns, pt, times the density. */
  gap: pt(0, 80),
  /** Between the blocks of a column, pt, times the density. */
  stack: pt(0, 40),
  /** Columns of different heights line up at their tops or their feet. */
  align: z.enum(["top", "bottom"]),
});
export type Section = z.infer<typeof SectionSchema>;

/**
 * What every invoice prints whatever its design: the title, the number,
 * both parties, the items and the totals. A design that hides or drops one
 * is refused where it is stored and wherever it is read (`DesignSchema`).
 */
export const REQUIRED_BLOCKS = ["title", "number", "seller", "buyer", "items", "totals"] as const;
export type RequiredBlock = (typeof REQUIRED_BLOCKS)[number];

/** Which of the required things `block` prints, if any. */
export function requiredBy(block: Block): RequiredBlock | undefined {
  if (block.kind === "title" || block.kind === "items" || block.kind === "totals") return block.kind;
  if (block.kind === "party") return block.party;
  if (block.kind === "meta" && block.rows.includes("number")) return "number";
  return undefined;
}

/** The required things `sections` leaves off the page, in `REQUIRED_BLOCKS` order. */
export function missingRequired(sections: readonly Section[]): RequiredBlock[] {
  const shown = new Set<RequiredBlock>();
  for (const s of sections) {
    if (s.hidden) continue;
    for (const c of s.columns) for (const b of c.blocks) {
      const r = b.hidden ? undefined : requiredBy(b);
      if (r) shown.add(r);
    }
  }
  return REQUIRED_BLOCKS.filter((r) => !shown.has(r));
}

/** The rules a whole design keeps, beyond each value's own range. */
function checkSections(sections: readonly Section[], ctx: z.RefinementCtx): void {
  const ids = new Set<string>();
  sections.forEach((s, i) => {
    if (ids.has(s.id)) ctx.addIssue({ code: "custom", message: `Two sections are named ${s.id}`, path: ["sections", i, "id"] });
    ids.add(s.id);
  });
  const missing = missingRequired(sections);
  if (missing.length > 0) {
    ctx.addIssue({ code: "custom", message: `An invoice always shows its ${missing.join(", ")}`, path: ["sections"] });
  }
  // A picture names the asset it prints; the logo and the signature are the business's.
  sections.forEach((s, i) =>
    s.columns.forEach((c, j) =>
      c.blocks.forEach((b, k) => {
        if (b.kind === "image" && (b.source === "picture") !== (b.asset !== undefined)) {
          ctx.addIssue({
            code: "custom",
            message: b.source === "picture" ? "A picture names its image" : `The ${b.source} is the business's: it names no image`,
            path: ["sections", i, "columns", j, "blocks", k, "asset"],
          });
        }
      }),
    ),
  );
  // One items table and one totals: the page editor places "Add line" by the table's end.
  for (const kind of ["items", "totals"] as const) {
    const n = sections.flatMap((s) => s.columns.flatMap((c) => c.blocks)).filter((b) => b.kind === kind).length;
    if (n > 1) ctx.addIssue({ code: "custom", message: `A design has one ${kind} block, not ${n}`, path: ["sections"] });
  }
}

const DesignShape = z.strictObject({
  version: z.literal(DESIGN_VERSION),
  id: DesignIdSchema,
  name: z.string().min(1).max(80),
  theme: ThemeSchema,
  margins: MarginsSchema,
  /** The page, top to bottom. */
  sections: z.array(SectionSchema).min(1).max(24),
  /** Printed at the foot of every page. */
  pageFooter: z.strictObject({ pageNumbers: z.boolean() }),
});

export const DesignSchema = DesignShape.superRefine((d, ctx) => checkSections(d.sections, ctx));

/**
 * The starter designs' ids (`starters.ts` holds the designs). A saved
 * design never takes one, so a draft's `designId` names one design or the
 * other. Append only: documents store them.
 */
export const STARTER_DESIGN_IDS = ["classic", "columns", "bold", "minimal", "colourful", "letterhead", "compact", "creative"] as const;
const STARTERS: ReadonlySet<string> = new Set(STARTER_DESIGN_IDS);

/**
 * A user's design, saved (PLAN decision 27): a design and what every record
 * carries — when it was made, the clock stamp of its last change, and a
 * tombstone once deleted (a draft that still names it keeps its look). A
 * draft references it by id: changing it restyles every draft that uses it.
 */
export const DesignRecordSchema = DesignShape.extend({
  createdAt: IsoDateTimeSchema,
  lastChange: ClockStampSchema,
  deletedAt: IsoDateTimeSchema.exactOptional(),
})
  .superRefine((d, ctx) => checkSections(d.sections, ctx))
  .refine((d) => !STARTERS.has(d.id), { error: "A saved design never takes a starter design's id", path: ["id"] });

/**
 * The images a design names itself (its pictures), by asset hash, once
 * each. Reads any JSON — an issued record's frozen design is opaque to
 * storage — and finds nothing in what is not a design.
 */
export function designAssets(design: unknown): string[] {
  const out = new Set<string>();
  const sections = (design as { sections?: unknown } | null)?.sections;
  if (!Array.isArray(sections)) return [];
  for (const s of sections) {
    const columns = (s as { columns?: unknown } | null)?.columns;
    if (!Array.isArray(columns)) continue;
    for (const c of columns) {
      const blocks = (c as { blocks?: unknown } | null)?.blocks;
      if (!Array.isArray(blocks)) continue;
      for (const b of blocks) {
        const block = b as { kind?: unknown; asset?: unknown } | null;
        if (block?.kind === "image" && typeof block.asset === "string") out.add(block.asset);
      }
    }
  }
  return [...out];
}

export interface DesignRecord extends Design {
  createdAt: string;
  lastChange: ClockStamp;
  deletedAt?: string;
}

/** Whether `id` names a starter design rather than a saved one. */
export function isStarterId(id: string): boolean {
  return STARTERS.has(id);
}

export interface Design {
  version: typeof DESIGN_VERSION;
  id: DesignId;
  name: string;
  theme: Theme;
  margins: z.infer<typeof MarginsSchema>;
  sections: Section[];
  pageFooter: { pageNumbers: boolean };
}

/**
 * The design in `raw` (a stored design, a snapshot's `design`), or why it is
 * not one. A `__proto__` key anywhere is refused: zod would drop it without
 * a word, and the design read back would differ from the one rendered.
 */
export function parseDesign(raw: unknown): { ok: true; design: Design } | { ok: false; error: string } {
  if (hasReservedKey(raw)) return { ok: false, error: "A design never uses __proto__, constructor or prototype as a key" };
  const r = DesignSchema.safeParse(raw);
  if (!r.success) {
    return { ok: false, error: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  }
  return { ok: true, design: r.data as Design };
}

function hasReservedKey(value: unknown, depth = 0): boolean {
  if (depth > 64 || typeof value !== "object" || value === null) return false;
  for (const key of Object.keys(value)) {
    if (RESERVED_KEYS.has(key)) return true;
    if (hasReservedKey((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}
