import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/**
 * One annex, ready to append: its bytes, and the banner to stamp on its first
 * page. The banner arrives already worded and lettered — this module knows how
 * to draw a label, not what an annex is called or which language says it.
 */
export interface AnnexDocument {
  /** Banner text, e.g. "Annex A — Site survey". */
  label: string;
  /** Named in the error when the PDF cannot be read. */
  fileName: string;
  data: Blob;
}

const BAND_HEIGHT = 26;
const BAND_PAD = 14;
const BANNER_SIZE = 10;

/**
 * The invoice's own typeface, so the annex banner matches the document it is
 * stapled to — and, more importantly, so the banner is not limited to WinAnsi.
 * `StandardFonts.HelveticaBold` threw outright on any codepoint outside
 * Latin-1: "Łódź" was enough to take a whole export down.
 */
const BANNER_FONT_URL = new URL(
  "../../document/fonts/Inter-600.ttf",
  import.meta.url,
);

async function readAsset(url: URL): Promise<Uint8Array> {
  if (url.protocol === "file:") {
    // Node (the test suite). Built at runtime so bundlers do not try to pull a
    // Node builtin into the browser/worker bundle, where this branch is dead —
    // there the URL is always http(s).
    const specifier = "node:fs/promises";
    const { readFile } = (await import(/* @vite-ignore */ specifier)) as {
      readFile: (p: URL) => Promise<Uint8Array>;
    };
    return new Uint8Array(await readFile(url));
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url.href}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * The banner's font: the one the caller gives, or this module's own copy of
 * Inter 600, read from beside it. A caller that has the font already gives
 * it — the desktop's issue path must: its Node bundle does not carry the
 * file this URL names (a browser bundle rewrites the URL, a Node one does not).
 */
let ownFont: Promise<Uint8Array> | undefined;
function bannerFontBytes(given?: Uint8Array): Promise<Uint8Array> {
  if (given) return Promise.resolve(given);
  // A read that failed is tried again next time, not remembered.
  ownFont ??= readAsset(BANNER_FONT_URL).catch((err: unknown) => {
    ownFont = undefined;
    throw err;
  });
  return ownFont;
}

/** Which codepoints a banner font can actually draw, once per font. */
const coverages = new WeakMap<Uint8Array, (codePoint: number) => boolean>();
function bannerCoverage(bytes: Uint8Array): (codePoint: number) => boolean {
  let covers = coverages.get(bytes);
  if (!covers) {
    const font = fontkit.create(bytes) as { hasGlyphForCodePoint(cp: number): boolean };
    covers = (cp: number) => font.hasGlyphForCodePoint(cp);
    coverages.set(bytes, covers);
  }
  return covers;
}

/**
 * Make a label drawable: collapse whitespace, then replace any run of
 * codepoints the font lacks with a single "?".
 *
 * Inter covers Latin, Greek and Cyrillic, so this only bites on scripts it has
 * no glyphs for at all (Arabic, CJK). Substituting is the only option that
 * keeps the export working — the alternative is the whole PDF failing because
 * one annex has a Chinese title.
 */
export function sanitizeForBanner(
  text: string,
  canEncode: (codePoint: number) => boolean,
): string {
  let out = "";
  let substituting = false;
  for (const ch of text.replace(/\s+/g, " ").trim()) {
    if (canEncode(ch.codePointAt(0)!)) {
      out += ch;
      substituting = false;
    } else if (!substituting) {
      out += "?";
      substituting = true;
    }
  }
  return out;
}

/** Truncate with an ellipsis so the banner text fits the page width. */
function fitText(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && font.widthOfTextAtSize(`${s}…`, size) > maxWidth) {
    s = s.slice(0, -1);
  }
  return `${s}…`;
}

export interface BannerGeometry {
  band: { x: number; y: number; width: number; height: number };
  rule: { start: { x: number; y: number }; end: { x: number; y: number } };
  text: { x: number; y: number; rotate: number };
  /** Space available for the label along the visual top edge. */
  maxWidth: number;
}

/**
 * Where the banner goes, in unrotated page space, for a page carrying /Rotate.
 *
 * `getSize()` reports the MediaBox, which ignores rotation, and pdf-lib's
 * drawing helpers work in that same unrotated space — so a band placed at
 * `y = height - BAND` lands on the *side* of a 90°-rotated page rather than
 * its top. Which page edge is visually "the top" depends on the rotation:
 *
 *   0° → y = height   90° → x = 0   180° → y = 0   270° → x = width
 *
 * Pure and exported so every rotation can be asserted directly.
 */
export function bannerGeometry(
  size: { width: number; height: number },
  rotation: number,
  fontSize = BANNER_SIZE,
): BannerGeometry {
  const { width: w, height: h } = size;
  // Distance from the visual top edge, inward, to the text baseline.
  const base = (BAND_HEIGHT + fontSize) / 2 - 1;
  const angle = ((rotation % 360) + 360) % 360;

  switch (angle) {
    case 90:
      return {
        band: { x: 0, y: 0, width: BAND_HEIGHT, height: h },
        rule: { start: { x: BAND_HEIGHT, y: 0 }, end: { x: BAND_HEIGHT, y: h } },
        text: { x: base, y: BAND_PAD, rotate: 90 },
        maxWidth: h - BAND_PAD * 2,
      };
    case 180:
      return {
        band: { x: 0, y: 0, width: w, height: BAND_HEIGHT },
        rule: { start: { x: 0, y: BAND_HEIGHT }, end: { x: w, y: BAND_HEIGHT } },
        text: { x: w - BAND_PAD, y: base, rotate: 180 },
        maxWidth: w - BAND_PAD * 2,
      };
    case 270:
      return {
        band: { x: w - BAND_HEIGHT, y: 0, width: BAND_HEIGHT, height: h },
        rule: { start: { x: w - BAND_HEIGHT, y: 0 }, end: { x: w - BAND_HEIGHT, y: h } },
        text: { x: w - base, y: h - BAND_PAD, rotate: 270 },
        maxWidth: h - BAND_PAD * 2,
      };
    default:
      return {
        band: { x: 0, y: h - BAND_HEIGHT, width: w, height: BAND_HEIGHT },
        rule: { start: { x: 0, y: h - BAND_HEIGHT }, end: { x: w, y: h - BAND_HEIGHT } },
        text: { x: BAND_PAD, y: h - base, rotate: 0 },
        maxWidth: w - BAND_PAD * 2,
      };
  }
}

function stampBanner(
  page: PDFPage,
  label: string,
  font: PDFFont,
  canEncode: (codePoint: number) => boolean,
) {
  const g = bannerGeometry(page.getSize(), page.getRotation().angle);

  // White band along the visual top edge, with a hairline on its inner side.
  page.drawRectangle({ ...g.band, color: rgb(1, 1, 1) });
  page.drawLine({ ...g.rule, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });

  const safe = sanitizeForBanner(label, canEncode);
  const text = fitText(safe, font, BANNER_SIZE, g.maxWidth);
  page.drawText(text, {
    x: g.text.x,
    y: g.text.y,
    size: BANNER_SIZE,
    font,
    rotate: degrees(g.text.rotate),
    color: rgb(0.07, 0.07, 0.07),
  });
}

async function bytesOf(a: AnnexDocument): Promise<Uint8Array> {
  return new Uint8Array(await a.data.arrayBuffer());
}

/**
 * Register fontkit and embed the banner font into a document.
 *
 * **`subset: false` is load-bearing.** pdf-lib 1.17.1's subsetter produces a
 * font program that renders almost nothing: "Annex A — Łódź site survey" came
 * out as "nn s s r" in both pdf.js and poppler, and the same in Preview. Text
 * extraction was *correct* the whole time — the ToUnicode CMap is fine and only
 * the outlines are missing — which is exactly why 22 tests and a claimed manual
 * check never caught it. Every annex banner this app has ever exported was
 * illegible.
 *
 * The price is the whole face (~160 kB deflated) per document, which is why
 * `appendStamped` only embeds when there is at least one annex to stamp.
 */
async function prepareBanner(doc: PDFDocument, given?: Uint8Array) {
  doc.registerFontkit(fontkit);
  const bytes = await bannerFontBytes(given);
  const font = await doc.embedFont(bytes, { subset: false });
  return { font, canEncode: bannerCoverage(bytes) };
}

/**
 * Append every annex's pages to `out`, stamping a banner on each one's first
 * page. Both export shapes are this same operation onto a different starting
 * document.
 */
async function appendStamped(out: PDFDocument, annexes: readonly AnnexDocument[], bannerFont?: Uint8Array): Promise<void> {
  if (annexes.length === 0) return;
  const { font, canEncode } = await prepareBanner(out, bannerFont);

  for (const a of annexes) {
    try {
      const src = await PDFDocument.load(await bytesOf(a), { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach((page, i) => {
        out.addPage(page);
        if (i === 0) stampBanner(page, a.label, font, canEncode);
      });
    } catch (err) {
      throw new Error(
        `Failed to append "${a.label}" (${a.fileName}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}

/** Append each annex's pages after `invoiceBytes`, stamping a banner on its
 *  first page (in `bannerFont`, when given: Inter 600's bytes). Returns the merged PDF bytes. */
export async function mergeWithAnnexes(
  invoiceBytes: Uint8Array,
  annexes: readonly AnnexDocument[],
  bannerFont?: Uint8Array,
): Promise<Uint8Array> {
  const out = await PDFDocument.load(invoiceBytes);
  await appendStamped(out, annexes, bannerFont);
  return out.save();
}

/** A standalone bundle of just the annexes (each first page stamped). */
export async function annexBundle(annexes: readonly AnnexDocument[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  await appendStamped(out, annexes);
  return out.save();
}
