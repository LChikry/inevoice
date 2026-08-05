import { DEFAULT_SLOTS, newId, type Template } from "@invoice-maker/core";
import { storage } from "./storage";

/**
 * The built-in template presets, seeded once on first run.
 *
 * They used to be seeded by the template dropdown on its first render, which
 * meant deleting all of them re-created them the next time the menu opened.
 * A persisted flag makes the deletion stick (F14), and "Classic" is derived
 * from DEFAULT_SLOTS rather than restating it, so the two cannot drift.
 */

const SEEDED_FLAG = "templates-seeded";

const BUILTINS: ReadonlyArray<Omit<Template, "id">> = [
  { name: "Classic", slots: { ...DEFAULT_SLOTS } },
  { name: "Columns", slots: { ...DEFAULT_SLOTS, header: "header/B", parties: "parties/B" } },
];

async function seed(): Promise<boolean> {
  if (await storage.getFlag(SEEDED_FLAG)) return false;
  await Promise.all(BUILTINS.map((b) => storage.putTemplate({ ...b, id: newId() })));
  await storage.setFlag(SEEDED_FLAG, true);
  return true;
}

let started: Promise<boolean> | undefined;

/**
 * Idempotent, and single-flight: the flag check is a read-then-write, so two
 * concurrent callers would otherwise both see "not seeded" and seed twice.
 */
export function seedTemplatePresets(): Promise<boolean> {
  started ??= seed();
  return started;
}
