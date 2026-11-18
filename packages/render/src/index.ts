// The render module (PLAN task P2): Typst behind a small interface. On the
// web, a worker (`./worker.ts`, started by the app) runs typst.ts; the page
// talks to it through `RenderClient` and patches SVG diffs in place.
export {
  applySvg,
  pageOffsets,
  RenderClient,
  type ExportFile,
  type ExportRequest,
  type RenderClientOptions,
  type Rendered,
  type RenderRequest,
  type WorkerLike,
} from "./client";
export { BUNDLED_FONT_URLS, BUNDLED_FONTS } from "./fonts";
export { hanPreference, type OptionalFontId } from "./scripts";
export type { FieldBox, ImageFile, PageSize, RenderTimings } from "./protocol";
