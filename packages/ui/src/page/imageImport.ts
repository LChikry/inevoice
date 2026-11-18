import type { MediaType } from "@inevoice/core";

/**
 * Bringing an image in (DS3): a logo, a signature, a picture. It is stored
 * once, by hash, as the renderer will print it — so the page and the PDF
 * read the same bytes, and a 12-megapixel photo is not carried into every
 * render:
 * - a raster over `MAX_IMAGE_SIDE` px on its longer side is scaled down to
 *   it: print quality for the widest image block (300 pt) at ~480 dpi;
 * - GIF and WebP are redrawn as PNG (a GIF's animation has no place on a
 *   page);
 * - SVG is kept as drawn, up to `MAX_SVG_BYTES`: it is sharp at any size.
 */
export const MAX_IMAGE_SIDE = 2000;
export const MAX_SVG_BYTES = 1_000_000;
/** Past this, a file is refused before it is read: no logo is this large. */
export const MAX_IMAGE_FILE = 25_000_000;

export type ImageType = Extract<MediaType, "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/svg+xml">;

const BY_EXTENSION: Record<string, ImageType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};
const TYPES: ReadonlySet<string> = new Set(Object.values(BY_EXTENSION));

/** The image type of a file — by its type, or its name when the browser gives none — or `undefined`. */
export function imageType(file: { type: string; name: string }): ImageType | undefined {
  if (TYPES.has(file.type)) return file.type as ImageType;
  if (file.type !== "") return undefined;
  return BY_EXTENSION[file.name.split(".").pop()?.toLowerCase() ?? ""];
}

/** What to do with a raster of `width`×`height`: keep its bytes, or draw it at a size in a type. */
export function imagePlan(
  type: Exclude<ImageType, "image/svg+xml">,
  width: number,
  height: number,
): { do: "keep" } | { do: "draw"; width: number; height: number; type: "image/png" | "image/jpeg" } {
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height));
  const out = type === "image/jpeg" ? "image/jpeg" : "image/png";
  if (scale === 1 && type === out) return { do: "keep" };
  return { do: "draw", width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), type: out };
}

export type PreparedImage = { ok: true; bytes: Uint8Array<ArrayBuffer>; mediaType: ImageType; name: string } | { ok: false; message: string };

const CHOOSE = "Choose a PNG, JPEG, GIF, WebP or SVG file.";

/** `file` as it is stored (above), or why it cannot be, with what to do. */
export async function prepareImage(file: File): Promise<PreparedImage> {
  const type = imageType(file);
  if (!type) return { ok: false, message: `${file.name} is not an image the page can print. ${CHOOSE}` };
  if (file.size > MAX_IMAGE_FILE) return { ok: false, message: `${file.name} is over 25 MB. Choose a smaller copy of it.` };
  if (type === "image/svg+xml") {
    if (file.size > MAX_SVG_BYTES) return { ok: false, message: `${file.name} is an SVG over 1 MB. Export it as a PNG instead.` };
    return { ok: true, bytes: new Uint8Array(await file.arrayBuffer()), mediaType: type, name: file.name };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, message: `${file.name} could not be read as an image: it may be damaged. Open it in an image editor and save it again, or choose another file.` };
  }
  try {
    const plan = imagePlan(type, bitmap.width, bitmap.height);
    if (plan.do === "keep") return { ok: true, bytes: new Uint8Array(await file.arrayBuffer()), mediaType: type, name: file.name };
    const canvas = new OffscreenCanvas(plan.width, plan.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return { ok: false, message: `${file.name} could not be resized here. Try again, or choose a copy under ${MAX_IMAGE_SIDE} px.` };
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, plan.width, plan.height);
    const blob = await canvas.convertToBlob({ type: plan.type, quality: 0.92 });
    return { ok: true, bytes: new Uint8Array(await blob.arrayBuffer()), mediaType: plan.type, name: file.name };
  } finally {
    bitmap.close();
  }
}
