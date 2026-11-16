import { Coverage } from "./coverage";
import { fontsToLoad, type OptionalFontId } from "./scripts";

export interface FontFile {
  /** Its source file's name — not the served URL's, which a build hashes. */
  name: string;
  bytes: Uint8Array;
}

/**
 * Makes sure `optional` holds the on-demand fonts that `strings` need beyond
 * the `base` fonts — loading with `load` until nothing is missing or nothing
 * is left to try (`fontsToLoad`, the page renderer's own rule) — and returns
 * those of them that print at least one character of `strings`: the fonts a
 * document was set with, beside the base ones.
 *
 * A font that cannot be loaded is skipped, never thrown: the PDF is made
 * with what there is, as the page was (its warning said so before the user
 * chose to issue), and the next call tries again.
 */
export async function fontsFor(
  strings: readonly string[],
  base: readonly FontFile[],
  optional: Map<OptionalFontId, FontFile>,
  load: (id: OptionalFontId) => Promise<FontFile>,
  prefer?: OptionalFontId,
): Promise<FontFile[]> {
  const lacking = new Coverage(base.map((f) => f.bytes)).missing(strings);
  if (lacking.length === 0) return [];
  const tried = new Set<OptionalFontId>(optional.keys());
  const stillMissing = () => new Coverage([...optional.values()].map((f) => f.bytes)).missing(lacking);
  for (let missing = stillMissing(); ; missing = stillMissing()) {
    const need = fontsToLoad(missing, tried, prefer);
    if (need.length === 0) break;
    for (const id of need) {
      tried.add(id);
      try {
        optional.set(id, await load(id));
      } catch {
        // Out of reach now (offline, never used before).
      }
    }
  }
  return [...optional.values()].filter((f) => new Coverage([f.bytes]).missing(lacking).length < lacking.length);
}
