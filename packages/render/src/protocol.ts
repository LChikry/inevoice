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

/**
 * An image the page prints (DS3), as the compiler reads it: at a path named
 * by its hash (`imagePath`), so a path never comes to mean other bytes and
 * the worker maps each one once.
 */
export const ImageFileSchema = z.strictObject({
  path: z.string().regex(/^\/assets\/[0-9a-f]{64}\.(png|jpg|gif|webp|svg)$/),
  bytes: z.instanceof(Uint8Array),
});
export type ImageFile = z.infer<typeof ImageFileSchema>;

export const ToRenderSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("init"),
    /** The bundled fonts, by URL: the renderer cannot start without them. */
    fonts: z.array(z.string()),
    /**
     * The fonts loaded on demand that this document needs, in fallback
     * order. One that cannot be fetched (offline, never used before) is
     * left out and named in `ready`: the renderer starts without it.
     */
    optionalFonts: z.array(z.strictObject({ url: z.string(), family: z.string() })),
  }),
  z.strictObject({
    type: z.literal("render"),
    seq: z.int(),
    /** Which document: another one resets the compiler's caches (memory stays bounded). */
    docKey: z.string(),
    design: z.string(),
    data: z.string(),
    /** The page lost what it held: send a whole SVG, not a diff. */
    full: z.boolean(),
    /** The images this worker has not been sent yet (it keeps those it has). */
    images: z.array(ImageFileSchema),
  }),
  /** A document's PDF files to save (task P3). */
  z.strictObject({
    type: z.literal("files"),
    id: z.int(),
    /** A draft is laid out now (print mode); an issued document's stored PDF is used as it was sent. */
    source: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("draft"), design: z.string(), data: z.string(), images: z.array(ImageFileSchema) }),
      z.strictObject({ kind: z.literal("issued"), sent: z.instanceof(Uint8Array) }),
    ]),
    annexes: z.array(z.strictObject({ title: z.string(), fileName: z.string().min(1), bytes: z.instanceof(Uint8Array) })),
    language: z.enum(["en", "fr"]),
    mode: z.enum(["merged", "separate"]),
    baseName: z.string().min(1),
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
  | { type: "ready"; timings: Record<string, number>; /** URLs of the optional fonts that could not be fetched. */ failedFonts: string[] }
  | {
      type: "rendered";
      seq: number;
      /** A whole SVG, or a diff against the last one this worker sent. */
      svg: string;
      diff: boolean;
      fields: FieldBox[];
      pages: PageSize[];
      /** The compiler's warnings. */
      warnings: string[];
      /** The characters none of the worker's fonts can print (each once). */
      missing: string[];
      timings: RenderTimings;
    }
  | { type: "files"; id: number; files: Array<{ fileName: string; bytes: Uint8Array }> }
  | { type: "error"; seq?: number; id?: number; message: string };
