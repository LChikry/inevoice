import { sha256 } from "@noble/hashes/sha2";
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

/**
 * The name of a Blob's bytes, read a chunk at a time: memory stays flat
 * however large the file (Web Crypto has no incremental digest, so it would
 * need the whole file in memory at once). Small Blobs go through Web Crypto,
 * which is faster; past `STREAM_FROM` bytes, a streamed SHA-256.
 */
export async function blobHash(blob: Blob): Promise<{ hash: AssetHash; size: number }> {
  // Anything else would be named as an empty file.
  if (!(blob instanceof Blob)) throw new TypeError("Not a Blob");
  if (blob.size < STREAM_FROM) {
    return { hash: await assetHash(new Uint8Array(await blob.arrayBuffer())), size: blob.size };
  }
  const h = sha256.create();
  let size = 0;
  for await (const chunk of blobChunks(blob)) {
    h.update(chunk);
    size += chunk.byteLength;
  }
  return { hash: Array.from(h.digest(), (b) => b.toString(16).padStart(2, "0")).join(""), size };
}

/** Below this, a Blob is hashed whole (faster); from it, streamed (flat memory). */
export const STREAM_FROM = 8 * 1024 * 1024;

/**
 * A Blob's bytes, `size` at a time, each read with `slice().arrayBuffer()`.
 * Not `blob.stream()`: Chrome failed a large IndexedDB-backed Blob's stream
 * in the engine's worker with "network error" (while `arrayBuffer()` of the
 * same Blob, and its stream in another worker, worked) — slices read the
 * same way everywhere, and memory stays one slice deep.
 */
export async function* blobChunks(blob: Blob, size = 4 * 1024 * 1024): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  if (!(blob instanceof Blob)) throw new TypeError("Not a Blob");
  for (let at = 0; at < blob.size; at += size) {
    yield new Uint8Array(await blob.slice(at, Math.min(blob.size, at + size)).arrayBuffer());
  }
}
