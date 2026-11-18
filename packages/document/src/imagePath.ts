import type { MediaType } from "@inevoice/core";

// Its own module, apart from the record view: the business screen imports
// it, and that screen is on the first screen — the view and its QR encoder
// are not (7 kB gzip, measured 2026-11-18).

const IMAGE_EXTENSIONS: Partial<Record<MediaType, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

/**
 * Where an image asset sits among the compiler's files: named by its hash
 * — a path never comes to mean other bytes, so the renderer maps it once —
 * with the extension Typst reads its format from. `undefined` for what is
 * not an image.
 */
export function imagePath(hash: string, mediaType: MediaType): string | undefined {
  const ext = IMAGE_EXTENSIONS[mediaType];
  return ext && /^[0-9a-f]{64}$/.test(hash) ? `/assets/${hash}.${ext}` : undefined;
}
