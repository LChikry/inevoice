import { t } from "./i18n";
import { newId } from "./id";
import type { Annex, Lang } from "./types";

/**
 * An annex's letter is its position in the invoice's annex list and nothing
 * else: the first is A, the second B. It is **derived, never stored** — a stored
 * letter is a second copy of the array order that every add, remove and move
 * has to remember to rewrite, and that an import can deliver out of step.
 */

/** 0 → "A", 25 → "Z", 26 → "AA", … (spreadsheet-style). */
export function annexLetter(index: number): string {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** The record for a PDF being attached. Its bytes are stored separately. */
export function newAnnex(file: { title: string; fileName: string; data: Blob }): Annex {
  return { id: newId(), title: file.title, fileName: file.fileName, sizeBytes: file.data.size };
}

/**
 * The letters an item cites, in annex order rather than citation order.
 * References to an annex that is no longer on the invoice are dropped.
 */
export function citedLetters(
  annexRefs: readonly string[],
  annexes: ReadonlyArray<{ id: string }>,
): string[] {
  const position = new Map(annexes.map((a, i) => [a.id, i] as const));
  return annexRefs
    .map((id) => position.get(id))
    .filter((i): i is number => i !== undefined)
    .sort((a, b) => a - b)
    .map((i) => annexLetter(i));
}

/**
 * How an annex is named in full, in the invoice's own language: "Annex A — Site
 * survey", "Pièce jointe A — Relevé". Falls back to the file name when the
 * annex has no title. This is the banner stamped on the annex's first page.
 */
export function annexLabel(
  lang: Lang,
  index: number,
  annex: { title: string; fileName: string },
): string {
  return `${t(lang, "annex")} ${annexLetter(index)} — ${annex.title || annex.fileName}`;
}
