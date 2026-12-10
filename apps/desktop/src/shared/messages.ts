import { z } from "zod";
import type { LibraryStatus, Outcome } from "./library";

/**
 * The desktop app's own messages, apart from the engine protocol (which is
 * `@inevoice/engine`'s, the same as on the web). Every one is validated
 * where it arrives: a message that does not parse is reported and dropped.
 *
 * - main → utility process: start the engine on a library file, serve a
 *   window's port, stop, and requests about snapshots and the issued-PDF
 *   folder (`ToUtility`); and what it answers (`FromUtility`).
 * - window → main: the IPC channels (`./bridge`, apart so the preload
 *   carries no schema library: its two payloads are checked by hand).
 *
 * No record, command or query travels any of these: a window's data goes
 * over its port, straight to the utility process.
 */

/** A snapshot's id: its file name in the snapshots folder, never a path. */
export const SnapshotIdSchema = z.string().regex(/^(daily|manual|before-restore)-[0-9T-]+Z\.sqlite$/).max(80);

/** What main asks of the utility process and waits for (`answer`). */
export const RequestSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("takeSnapshot") }),
  /** Put snapshot `snapshot` in the library's place (the windows' commands settled first, by main). */
  z.strictObject({ type: z.literal("restore"), snapshot: SnapshotIdSchema }),
  /** The issued-PDF folder chosen (absolute), or null: none. */
  z.strictObject({ type: z.literal("pdfFolder"), path: z.string().min(1).nullable() }),
]);
export type Request = z.infer<typeof RequestSchema>;

export const ToUtilitySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    /** The library's SQLite file, absolute. */
    library: z.string().min(1),
    /** The snapshots folder, absolute. */
    snapshots: z.string().min(1),
    /** The issued-PDF folder, absolute, or null. */
    pdfFolder: z.string().min(1).nullable(),
    appVersion: z.string().min(1),
    /** The user's languages, best first (the Han font for issued PDFs). */
    languages: z.array(z.string()),
  }),
  z.strictObject({ type: z.literal("request"), id: z.int().nonnegative(), request: RequestSchema }),
  /** Serve the port that comes with this message (a window's). */
  z.strictObject({ type: z.literal("connect") }),
  /** Let every write land, close the library, exit. */
  z.strictObject({ type: z.literal("stop") }),
]);
export type ToUtility = z.infer<typeof ToUtilitySchema>;

const SnapshotInfoSchema = z.strictObject({
  id: SnapshotIdSchema,
  kind: z.enum(["daily", "manual", "before-restore"]),
  takenAt: z.iso.datetime(),
  bytes: z.int().nonnegative(),
});

export const LibraryStatusSchema = z.strictObject({
  snapshots: z.array(SnapshotInfoSchema),
  snapshotProblem: z.string().optional(),
  pdfFolder: z.strictObject({ path: z.string().nullable(), problem: z.string().optional(), last: z.string().optional() }),
  restored: z
    .strictObject({ at: z.iso.datetime(), takenAt: z.iso.datetime(), carried: z.int().nonnegative(), problems: z.array(z.string()) })
    .optional(),
  restoreProblem: z.string().optional(),
}) satisfies z.ZodType<LibraryStatus>;

const OutcomeSchema = z.union([
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ ok: z.literal(false), message: z.string() }),
]) satisfies z.ZodType<Outcome>;

export const FromUtilitySchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready"), engine: z.string() }),
  /** The snapshots and the issued-PDF folder, whenever they change. */
  z.strictObject({ type: z.literal("status"), status: LibraryStatusSchema }),
  /** The answer to request `id`. */
  z.strictObject({ type: z.literal("answer"), id: z.int().nonnegative(), outcome: OutcomeSchema }),
  /** The library could not be opened: windows are told, over their ports, by the engine's notice. */
  z.strictObject({ type: z.literal("failed"), message: z.string() }),
  z.strictObject({ type: z.literal("stopped") }),
]);
export type FromUtility = z.infer<typeof FromUtilitySchema>;
