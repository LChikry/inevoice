import { z } from "zod";
import { NonBlankSchema } from "../record/scalars";

/**
 * An **asset**: a binary the user brought in or the app produced — a logo, a
 * font, an annex PDF, an issued document's PDF. Stored once, named by the
 * SHA-256 of its bytes, never modified: the same bytes always have the same
 * name, so an asset is deduplicated wherever it comes from (two documents
 * citing one survey, an import of a file already here), and a name can never
 * come to mean different bytes.
 *
 * Records refer to an asset by hash and never hold its bytes. This is its
 * metadata; the bytes live in storage under the same hash.
 */

/** SHA-256 in lower-case hex: one spelling per hash, so equal names are equal strings. */
export type AssetHash = string;

export const AssetHashSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, { error: "Asset hash must be a SHA-256 in lower-case hex" });

/**
 * The kinds of file the app can do something with: PDF (annexes, issued
 * documents), the common image formats for logos and signatures, and
 * TrueType/OpenType fonts. Anything else has no use, so it is not stored.
 * Which image formats the renderer reads is confirmed when it is built
 * (P1, P2), and this list follows it.
 */
export const MEDIA_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "font/ttf",
  "font/otf",
] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export interface Asset {
  hash: AssetHash;
  mediaType: MediaType;
  /** Bytes. A fact about the file, fixed when it is stored. */
  size: number;
  /** The file's name when it was brought in. Absent for a rendered PDF or a pasted image. */
  originalName?: string;
}

export const AssetSchema = z.strictObject({
  hash: AssetHashSchema,
  mediaType: z.enum(MEDIA_TYPES),
  // Not zero: no file the app accepts is empty.
  size: z.int().min(1),
  originalName: NonBlankSchema.exactOptional(),
});

/**
 * The name of these bytes: their SHA-256, lower-case hex. Takes a view over an
 * ordinary `ArrayBuffer` (what `Blob.arrayBuffer()` and `fetch` give), because
 * Web Crypto refuses shared memory — and copying a large annex just to hash it
 * would double it in memory.
 */
export async function assetHash(bytes: Uint8Array<ArrayBuffer>): Promise<AssetHash> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
