import { z } from "zod";
import { IdSchema, type Id } from "../record/scalars";

/**
 * What the record needs to know about a **design** — how a document looks —
 * before the design model itself exists (task P1 defines it, in
 * `packages/document`: theme tokens and a tree of blocks bound to record
 * fields).
 *
 * Two things only:
 * - a **reference**: a draft names the design it is shown in by id, and is
 *   re-rendered when that design changes. It is a reference on purpose, unlike
 *   the parties, which are copied: changing a design is meant to restyle the
 *   drafts that use it.
 * - a **snapshot**: issuing freezes the design as it was, so the issued
 *   document renders the same forever. Core treats it as opaque JSON; P1 owns
 *   its shape and its versioning.
 */

/** A design's id: a starter design's stable name, or a saved design's id. */
export type DesignId = Id;
export const DesignIdSchema = IdSchema;

/** A JSON value: what the design snapshot and operation patches carry. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** The design an issued document was rendered with, frozen at issue. */
export interface DesignSnapshot {
  designId: DesignId;
  design: JsonValue;
}

/**
 * Design JSON must never use `__proto__` as a key. `z.json()` drops such a key
 * without a word (assigning it would replace the parsed object's prototype),
 * so a frozen design holding one would differ from the design that was
 * rendered. Whatever builds designs (P1) never writes one; whatever imports
 * them scans the raw JSON first (task M5).
 */
export const DesignSnapshotSchema = z.strictObject({
  designId: DesignIdSchema,
  design: z.json(),
});
