import type { Attachment } from "./types";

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

/** Return a copy of the list with letters reassigned to match array order. */
export function relabelAttachments(attachments: Attachment[]): Attachment[] {
  return attachments.map((a, i) => {
    const letter = annexLetter(i);
    return a.letter === letter ? a : { ...a, letter };
  });
}

/** Letters (in order) an item cites, resolved from live attachment ids. */
export function citedLetters(annexRefs: string[], attachments: Attachment[]): string[] {
  const order = new Map(attachments.map((a, i) => [a.id, i] as const));
  return annexRefs
    .filter((id) => order.has(id))
    .sort((a, b) => order.get(a)! - order.get(b)!)
    .map((id) => attachments[order.get(id)!]!.letter);
}
