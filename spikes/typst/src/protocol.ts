/** Messages between the page and the Typst worker. */

/**
 * How an edit reaches the screen:
 * - `full`: recompile from scratch, worker renders every page to an SVG string.
 * - `incremental`: compile a delta, worker renders every page to an SVG string.
 * - `patch`: compile a delta, worker renders an SVG *diff* — unchanged
 *   elements are references to what the page already shows — and the page
 *   patches its SVG in place, reusing every unchanged node.
 */
export type Mode = "incremental" | "full" | "patch";

export interface FieldBox {
  id: string;
  page: number;
  /** Top-left of the field, pt from the page's top-left. */
  x: number;
  y: number;
  /** Width available to the field (its column), pt. */
  w: number;
  /** Width the text actually takes, pt. */
  textW: number;
  h: number;
  /** Type size and weight the value prints at. */
  size: number;
  weight: number;
  align: string;
}

export interface PageBox {
  /** pt from the top of the rendered SVG. */
  pageOffset: number;
  width: number;
  height: number;
}

export type ToWorker =
  | { type: "init"; fonts: Record<string, string>; cold: boolean }
  | { type: "render"; seq: number; data: string; mode: Mode }
  | { type: "pdf"; data: string };

export interface RenderTimings {
  /** Typst compile: layout of the changed document. */
  compile: number;
  /** Hand the compiled result to the renderer (merge a delta, or reset). */
  load: number;
  /** Produce the SVG for every page. */
  svg: number;
  /** Ask the document where its fields landed. */
  query: number;
  /** Bytes of compiled artifact moved from compiler to renderer. */
  artifactBytes: number;
  /** WASM linear memory held by the worker's compiler + renderer, MB. */
  wasmMB: number;
}

export type FromWorker =
  | { type: "ready"; timings: Record<string, number> }
  | {
      type: "rendered";
      seq: number;
      /** A whole document, or in `patch` mode a diff against the last one sent. */
      svg: string;
      diff: boolean;
      fields: FieldBox[];
      pages: PageBox[];
      timings: RenderTimings;
    }
  | { type: "pdf"; bytes: Uint8Array; ms: number }
  | { type: "error"; message: string };
