import { z } from "zod";

/**
 * Messages between a page and its render worker. Validated where they arrive
 * (a worker message crosses a boundary): a message that does not parse is
 * answered with an error, never acted on.
 */

/** Where a field landed, as the Typst program reports it (`field` in program.typ). */
export const FieldBoxSchema = z.object({
  id: z.string(),
  page: z.number(),
  /** Top-left, pt from the page's top-left. */
  x: z.number(),
  y: z.number(),
  /** Width available to the field (its column), pt. */
  w: z.number(),
  /** Width the text takes, pt. */
  textW: z.number(),
  h: z.number(),
  size: z.number(),
  weight: z.number(),
  font: z.string(),
  color: z.string(),
  caps: z.boolean(),
  align: z.string(),
  empty: z.boolean(),
});
export type FieldBox = z.infer<typeof FieldBoxSchema>;

export interface PageSize {
  width: number;
  height: number;
}

/** A region of the document, pt, pages stacked top to bottom. */
const RectSchema = z.strictObject({
  lo: z.strictObject({ x: z.number(), y: z.number() }),
  hi: z.strictObject({ x: z.number(), y: z.number() }),
});
export type Rect = z.infer<typeof RectSchema>;

export const ToRenderSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("init"), fonts: z.array(z.string()) }),
  z.strictObject({
    type: z.literal("render"),
    seq: z.int(),
    /** Which document: another one resets the compiler's caches (memory stays bounded). */
    docKey: z.string(),
    design: z.string(),
    data: z.string(),
    /** Only what is in this region is drawn; null: every page. */
    window: RectSchema.nullable(),
    /** The page lost what it held: send a whole SVG, not a diff. */
    full: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("pdf"),
    id: z.int(),
    design: z.string(),
    data: z.string(),
  }),
]);
export type ToRender = z.infer<typeof ToRenderSchema>;

export interface RenderTimings {
  compile: number;
  load: number;
  svg: number;
  query: number;
  /** Bytes of compiled artifact moved from compiler to renderer. */
  artifactBytes: number;
  /** WASM linear memory the worker holds, MB. */
  wasmMB: number;
}

export type FromRender =
  | { type: "ready"; timings: Record<string, number> }
  | {
      type: "rendered";
      seq: number;
      /** A whole SVG, or a diff against the last one this worker sent. */
      svg: string;
      diff: boolean;
      fields: FieldBox[];
      pages: PageSize[];
      /** Characters no bundled font can draw, and the compiler's warnings. */
      warnings: string[];
      timings: RenderTimings;
    }
  | { type: "pdf"; id: number; bytes: Uint8Array }
  | { type: "error"; seq?: number; id?: number; message: string };
