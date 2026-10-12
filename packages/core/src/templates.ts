import { DEFAULT_SLOTS } from "./defaults";
import type { Template } from "./types";

/**
 * The presets every installation has, **computed rather than stored**.
 *
 * These used to be written into the templates table on first run behind a
 * `templates-seeded` flag. That was persisting code: "Classic" *is*
 * `DEFAULT_SLOTS` and "Columns" is `DEFAULT_SLOTS` with two overrides, so the
 * rows carried no information the source did not already have. It also created
 * the problem it then needed machinery to solve — deleting every preset
 * re-seeded them on the next read, so the deletion had to be made to stick with
 * a persisted flag, a read-then-write, and a single-flight promise.
 *
 * They deliberately have **no id**. A built-in is not a record: there is nothing
 * to delete, nothing for an imported preset to collide with, and no sentinel
 * that every consumer would have to remember to test for. Applying one copies
 * its slots onto the invoice, exactly as a saved preset does (ADR-0008).
 */
export const BUILT_IN_PRESETS: ReadonlyArray<Omit<Template, "id">> = [
  { name: "Classic", slots: { ...DEFAULT_SLOTS } },
  { name: "Columns", slots: { ...DEFAULT_SLOTS, header: "header/B", parties: "parties/B" } },
];
