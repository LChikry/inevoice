import fontkit from "@pdf-lib/fontkit";

/**
 * Which characters no bundled font can draw. Typst prints such a character
 * as an empty box and says nothing; the app must say something instead
 * ("This font cannot print ✓ in the client's name"), so the text a page is
 * built from is checked against the fonts it is set in.
 */
export class Coverage {
  private readonly fonts: Array<{ hasGlyphForCodePoint(cp: number): boolean }>;
  private readonly known = new Map<number, boolean>();

  constructor(fontBytes: Uint8Array[]) {
    this.fonts = fontBytes.map((b) => fontkit.create(b as never) as never);
  }

  /** The characters in `strings` that no font has, each once, in order of first use. */
  missing(strings: Iterable<string>): string[] {
    const out: string[] = [];
    const seen = new Set<number>();
    for (const s of strings) {
      for (const ch of s) {
        const cp = ch.codePointAt(0)!;
        // Whitespace, controls and joiners print as nothing anyway.
        if (cp < 0x21 || (cp >= 0x7f && cp < 0xa1) || (cp >= 0x200b && cp <= 0x200f) || cp === 0xfeff) continue;
        let has = this.known.get(cp);
        if (has === undefined) {
          has = this.fonts.some((f) => f.hasGlyphForCodePoint(cp));
          this.known.set(cp, has);
        }
        if (!has && !seen.has(cp)) {
          seen.add(cp);
          out.push(ch);
        }
      }
    }
    return out;
  }
}

/** Every string in a JSON value. */
export function* stringsIn(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (Array.isArray(value)) for (const v of value) yield* stringsIn(v);
  else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) yield* stringsIn(v);
}
