import {
  ClockStampSchema,
  DesignIdSchema,
  IsoDateTimeSchema,
  RESERVED_KEYS,
  type ClockStamp,
  type DesignId,
} from "@inevoice/core";
import { z } from "zod";

/**
 * The **design**: how a document looks, as data — a theme (fonts, colours,
 * sizes, spacing) and a tree of blocks bound to the record. Starter designs
 * ship as data (`starters.ts`); a user's designs are the same shape.
 *
 * Every value is typed — a colour is a `#rrggbb`, a size a number in a range,
 * a font one of the bundled families — so no design, whoever wrote it, can
 * carry Typst markup: the program that lays it out (`typst/program.typ`)
 * reads the design as JSON and never evaluates a string from it.
 *
 * Versioned: an issued record freezes the design it was rendered with
 * (`DesignSnapshot`), so a design must load as long as records hold it. A
 * change to this shape bumps `DESIGN_VERSION` and reads the older one.
 */
export const DESIGN_VERSION = 1;

/** A colour: `#rrggbb`, lower case, one spelling per colour. */
const ColorSchema = z.string().regex(/^#[0-9a-f]{6}$/, { error: "A colour is #rrggbb, lower case" });
export type Color = string;

/**
 * Font families the app bundles (OFL), as Typst knows them — each in four
 * weights, 400 to 700, so no style asks for a weight its family lacks. The
 * renderer falls back to Noto for scripts they lack. Stored in designs and
 * frozen in issued records: append, never rename or remove (README 29).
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

/** A width in a columns block: a fraction of what is left (`"1fr"`) or points. */
const WidthSchema = z.union([z.string().regex(/^[1-9][0-9]?fr$/), pt(10, 600)]);

type BlockShape =
  | { kind: "title"; style?: TextStyle; align?: z.infer<typeof AlignSchema> }
  | { kind: "meta"; rows: Array<z.infer<typeof MetaRowSchema>>; layout: "table" | "stacked" | "values"; align?: z.infer<typeof AlignSchema>; style?: TextStyle }
  | { kind: "party"; party: "seller" | "buyer"; label: boolean; emphasis: "name" | "plain"; style?: TextStyle; lineStyle?: TextStyle }
  | { kind: "items"; columns: Array<z.infer<typeof ItemColumnSchema>>; style: "lines" | "zebra" | "boxed"; descriptions: boolean }
  | { kind: "totals"; align: "left" | "right"; width: number }
  | { kind: "payment"; layout: "grid" | "list"; columns: number }
  | { kind: "notes" }
  | { kind: "thankYou"; style?: TextStyle }
  | { kind: "footerText" }
  | { kind: "annexes" }
  | { kind: "text"; text: Record<string, string>; style?: TextStyle; align?: z.infer<typeof AlignSchema> }
  | { kind: "image"; source: "logo"; width: number; align?: z.infer<typeof AlignSchema> }
  | { kind: "rule"; weight: number; color: "rule" | "accent" | "ink" }
  | { kind: "spacer"; size: number; push?: boolean }
  | { kind: "group"; blocks: Block[]; gap: number; fill?: boolean; padding?: number; keepTogether?: boolean; ruleAbove?: boolean }
  | { kind: "columns"; columns: Array<{ width: z.infer<typeof WidthSchema>; blocks: Block[] }>; gap: number; align?: "top" | "bottom" };
export type Block = BlockShape;

export const BlockSchema: z.ZodType<Block> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("title"), style: TextStyleSchema.optional(), align: AlignSchema.optional() }),
    z.strictObject({
      kind: z.literal("meta"),
      rows: z.array(MetaRowSchema).min(1),
      /** `table`: label beside value; `stacked`: label above; `values`: the values alone. */
      layout: z.enum(["table", "stacked", "values"]),
      align: AlignSchema.optional(),
      style: TextStyleSchema.optional(),
    }),
    z.strictObject({
      kind: z.literal("party"),
      party: z.enum(["seller", "buyer"]),
      label: z.boolean(),
      emphasis: z.enum(["name", "plain"]),
      /** The name's look; `lineStyle`, the other lines'. */
      style: TextStyleSchema.optional(),
      lineStyle: TextStyleSchema.optional(),
    }),
    z.strictObject({
      kind: z.literal("items"),
      columns: z.array(ItemColumnSchema).min(1),
      style: z.enum(["lines", "zebra", "boxed"]),
      descriptions: z.boolean(),
    }),
    z.strictObject({ kind: z.literal("totals"), align: z.enum(["left", "right"]), width: pt(120, 520) }),
    z.strictObject({ kind: z.literal("payment"), layout: z.enum(["grid", "list"]), columns: z.int().min(1).max(4) }),
    z.strictObject({ kind: z.literal("notes") }),
    z.strictObject({ kind: z.literal("thankYou"), style: TextStyleSchema.optional() }),
    z.strictObject({ kind: z.literal("footerText") }),
    z.strictObject({ kind: z.literal("annexes") }),
    z.strictObject({
      kind: z.literal("text"),
      // Text the design itself prints (a heading), per language: { en, fr }.
      text: z.record(z.enum(["en", "fr"]), z.string().max(200)),
      style: TextStyleSchema.optional(),
      align: AlignSchema.optional(),
    }),
    z.strictObject({ kind: z.literal("image"), source: z.literal("logo"), width: pt(16, 300), align: AlignSchema.optional() }),
    z.strictObject({ kind: z.literal("rule"), weight: pt(0.25, 4), color: z.enum(["rule", "accent", "ink"]) }),
    z.strictObject({
      kind: z.literal("spacer"),
      size: pt(0, 200),
      /** Takes all the room left, so what follows sits at the foot of the page (at least `size` below). */
      push: z.boolean().optional(),
    }),
    z.strictObject({
      kind: z.literal("group"),
      blocks: z.array(BlockSchema),
      gap: pt(0, 80),
      fill: z.boolean().optional(),
      padding: pt(0, 40).optional(),
      keepTogether: z.boolean().optional(),
      /** A hairline above the group, the group's padding below it. */
      ruleAbove: z.boolean().optional(),
    }),
    z.strictObject({
      kind: z.literal("columns"),
      columns: z.array(z.strictObject({ width: WidthSchema, blocks: z.array(BlockSchema) })).min(1).max(4),
      gap: pt(0, 80),
      align: z.enum(["top", "bottom"]).optional(),
    }),
  ]),
) as z.ZodType<Block>;

export const DesignSchema = z.strictObject({
  version: z.literal(DESIGN_VERSION),
  id: DesignIdSchema,
  name: z.string().min(1).max(80),
  theme: ThemeSchema,
  margins: MarginsSchema,
  /** The page, top to bottom: blocks flow, and break across pages where they must. */
  blocks: z.array(BlockSchema).min(1),
  /** Printed at the foot of every page. */
  pageFooter: z.strictObject({ pageNumbers: z.boolean() }),
});

/**
 * The starter designs' ids (`starters.ts` holds the designs). A saved
 * design never takes one, so a draft's `designId` names one design or the
 * other. Append only: documents store them.
 */
export const STARTER_DESIGN_IDS = ["classic", "columns"] as const;
const STARTERS: ReadonlySet<string> = new Set(STARTER_DESIGN_IDS);

/**
 * A user's design, saved (PLAN decision 27): a design and what every record
 * carries — when it was made, the clock stamp of its last change, and a
 * tombstone once deleted (a draft that still names it keeps its look). A
 * draft references it by id: changing it restyles every draft that uses it.
 */
export const DesignRecordSchema = DesignSchema.extend({
  createdAt: IsoDateTimeSchema,
  lastChange: ClockStampSchema,
  deletedAt: IsoDateTimeSchema.exactOptional(),
}).refine((d) => !STARTERS.has(d.id), { error: "A saved design never takes a starter design's id", path: ["id"] });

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
  blocks: Block[];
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
