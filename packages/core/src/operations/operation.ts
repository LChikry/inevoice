import { z } from "zod";
import type { JsonValue } from "../design/design";
import { IdSchema, type Id } from "../record/scalars";
import { compareHlc, HlcSchema, type Hlc } from "./hlc";

/**
 * An **operation**: one entry in a document's operation log, the shape the
 * engine (task M4) persists. Each user intention — set a field, add a line,
 * issue — becomes one operation: the patches that apply it, the patches that
 * undo it, and when and where it happened. Undo and redo apply the inverse
 * and forward patches; sync replays operations from other devices in
 * `compareOperations` order.
 */

/**
 * One change to a JSON document, in **immer's patch shape** — what immer's
 * `produceWithPatches` emits and `applyPatches` takes — so the engine uses
 * immer's own functions with no conversion. Defined structurally here because
 * core does not depend on immer.
 *
 * Validated because patches cross boundaries: worker messages, storage, other
 * devices. A path can never reach an object's prototype; values are JSON,
 * which is all a document holds.
 */
export type PatchPath = Array<string | number>;
export type Patch =
  | { op: "add" | "replace"; path: PatchPath; value: JsonValue }
  | { op: "remove"; path: PatchPath };

const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const PathSchema = z.array(
  z.union([
    z.string().refine((key) => !RESERVED_KEYS.has(key), {
      error: (issue) => `A patch path cannot contain ${String(issue.input)}`,
    }),
    z.int().min(0),
  ]),
);

export const PatchSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.enum(["add", "replace"]), path: PathSchema, value: z.json() }),
  z.strictObject({ op: z.literal("remove"), path: PathSchema }),
]);

export interface Operation {
  id: Id;
  documentId: Id;
  /** When it happened, on a hybrid logical clock. */
  hlc: Hlc;
  /** The device it happened on; breaks ties between equal clocks. */
  deviceId: Id;
  /**
   * The command that made it (`setLineField`, `addLine`, `issue`): a
   * camelCase name. Not a closed list: the set of commands is the engine's
   * and grows with the app, and an operation logged by a newer build must
   * still replay on an older one — its patches say everything that applying
   * it needs.
   */
  kind: string;
  /** Applied in order, they make the change. Never empty. */
  forward: Patch[];
  /** Applied in order to the result, they undo it. Never empty. */
  inverse: Patch[];
}

export const OperationSchema = z.strictObject({
  id: IdSchema,
  documentId: IdSchema,
  hlc: HlcSchema,
  deviceId: IdSchema,
  kind: z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/, {
    error: "An operation kind is a camelCase command name",
  }),
  forward: z.array(PatchSchema).min(1),
  inverse: z.array(PatchSchema).min(1),
});

/**
 * The one order every device agrees on: by clock, then device id, then
 * operation id. Clocks alone can tie across devices; device and operation ids
 * make the order total, so replaying the same operations anywhere gives the
 * same document.
 */
export function compareOperations(
  a: Pick<Operation, "hlc" | "deviceId" | "id">,
  b: Pick<Operation, "hlc" | "deviceId" | "id">,
): number {
  return compareHlc(a.hlc, b.hlc) || compareText(a.deviceId, b.deviceId) || compareText(a.id, b.id);
}

/** By UTF-16 code unit, the same on every device (unlike `localeCompare`). */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
