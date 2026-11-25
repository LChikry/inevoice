import { z } from "zod";

/**
 * The desktop app's own messages, apart from the engine protocol (which is
 * `@inevoice/engine`'s, the same as on the web). Every one is validated
 * where it arrives: a message that does not parse is reported and dropped.
 *
 * - main → utility process: start the engine on a library file, serve a
 *   window's port, stop (`ToUtility`); and what it answers (`FromUtility`).
 * - window → main: the IPC channels (`./bridge`, apart so the preload
 *   carries no schema library: its two payloads are checked by hand).
 *
 * No record, command or query travels any of these: a window's data goes
 * over its port, straight to the utility process.
 */

export const ToUtilitySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    /** The library's SQLite file, absolute. */
    library: z.string().min(1),
    appVersion: z.string().min(1),
    /** The user's languages, best first (the Han font for issued PDFs). */
    languages: z.array(z.string()),
  }),
  /** Serve the port that comes with this message (a window's). */
  z.strictObject({ type: z.literal("connect") }),
  /** Let every write land, close the library, exit. */
  z.strictObject({ type: z.literal("stop") }),
]);
export type ToUtility = z.infer<typeof ToUtilitySchema>;

export const FromUtilitySchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ready"), engine: z.string() }),
  /** The library could not be opened: windows are told, over their ports, by the engine's notice. */
  z.strictObject({ type: z.literal("failed"), message: z.string() }),
  z.strictObject({ type: z.literal("stopped") }),
]);
export type FromUtility = z.infer<typeof FromUtilitySchema>;
