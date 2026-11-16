/**
 * The fonts loaded only when a document needs them (PLAN decision 26): Noto
 * Sans JP, SC, TC and KR, one weight each. They are too large to ship with
 * every start (4–8 MB each), and a document in Latin, Arabic or Greek never
 * needs one. This module decides *which* to load for the characters the
 * loaded fonts cannot print; it knows no URL and reads no font, so both
 * renderers (the page's worker, the engine's at issue) decide alike.
 */
export type OptionalFontId = "jp" | "sc" | "tc" | "kr";

/** Each font's family, as Typst knows it: the program's fallback list names the loaded ones. */
export const OPTIONAL_FAMILIES: Record<OptionalFontId, string> = {
  jp: "Noto Sans JP",
  sc: "Noto Sans SC",
  tc: "Noto Sans TC",
  kr: "Noto Sans KR",
};

type Ranges = ReadonlyArray<readonly [number, number]>;
const HANGUL: Ranges = [[0x1100, 0x11ff], [0x3130, 0x318f], [0xa960, 0xa97f], [0xac00, 0xd7ff]];
const KANA: Ranges = [[0x3040, 0x30ff], [0x31f0, 0x31ff], [0xff66, 0xff9f]];
/** Han characters and what is set with them: radicals, CJK punctuation, full-width forms. */
const HAN: Ranges = [
  [0x2e80, 0x2fdf], [0x3000, 0x303f], [0x3100, 0x312f], [0x31a0, 0x31ef], [0x3200, 0x4dbf], [0x4e00, 0x9fff],
  [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff65], [0xffa0, 0xffef], [0x20000, 0x323af],
];

const within = (ranges: Ranges, cp: number) => ranges.some(([from, to]) => cp >= from && cp <= to);
const any = (chars: readonly string[], ranges: Ranges) => chars.some((ch) => within(ranges, ch.codePointAt(0) ?? 0));

/**
 * The fonts to load next for `missing` — the characters no loaded font can
 * print — given those already `loaded`. Empty when no optional font can
 * help (an emoji) or every one that could is loaded.
 *
 * Hangul is Korean and kana is Japanese, whatever is preferred. Han
 * characters alone do not say whose they are (日本語 is in all four fonts,
 * drawn in each region's forms), so they take `prefer` — the caller's best
 * guess, `hanPreference` — then Simplified Chinese, the largest. When this
 * round already loads a font for kana or Hangul, the Han characters wait
 * for it: it very likely holds them, and the text beside kana is Japanese.
 * A caller loads what this returns, checks again, and calls again while
 * characters stay missing: each call names fonts not yet loaded, so it ends.
 */
export function fontsToLoad(
  missing: readonly string[],
  loaded: ReadonlySet<OptionalFontId>,
  prefer?: OptionalFontId,
): OptionalFontId[] {
  const out: OptionalFontId[] = [];
  if (any(missing, HANGUL) && !loaded.has("kr")) out.push("kr");
  if (any(missing, KANA) && !loaded.has("jp")) out.push("jp");
  if (out.length === 0 && any(missing, HAN)) {
    const order: OptionalFontId[] = [...(prefer ? [prefer] : []), "sc", "tc", "jp", "kr"];
    const next = order.find((id) => !loaded.has(id));
    if (next) out.push(next);
  }
  return out;
}

const BY_COUNTRY: Record<string, OptionalFontId> = { JP: "jp", KR: "kr", KP: "kr", CN: "sc", SG: "sc", TW: "tc", HK: "tc", MO: "tc" };

/**
 * Whose Han characters a document's most likely are: its client's country,
 * else its business's (`countries`, in that order, ISO 3166 alpha-2), else
 * the first of the user's `languages` (BCP 47) that says. Nothing when
 * nothing says.
 */
export function hanPreference(countries: ReadonlyArray<string | undefined>, languages: readonly string[]): OptionalFontId | undefined {
  for (const c of countries) {
    const id = c ? BY_COUNTRY[c.toUpperCase()] : undefined;
    if (id) return id;
  }
  for (const l of languages) {
    const tag = l.toLowerCase();
    if (tag.startsWith("ja")) return "jp";
    if (tag.startsWith("ko")) return "kr";
    if (tag.startsWith("zh")) return /hant|-tw|-hk|-mo/.test(tag) ? "tc" : "sc";
  }
  return undefined;
}
