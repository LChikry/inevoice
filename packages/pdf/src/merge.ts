import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Attachment } from "@invoice-maker/core";

const BAND_HEIGHT = 26;
const BAND_PAD = 14;

async function bytesOf(a: Attachment): Promise<Uint8Array> {
  return new Uint8Array(await a.data.arrayBuffer());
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

function stampBanner(page: PDFPage, label: string, bold: PDFFont, regular: PDFFont) {
  const { width, height } = page.getSize();
  const top = height;

  // White band across the top with a hairline beneath it.
  page.drawRectangle({
    x: 0,
    y: top - BAND_HEIGHT,
    width,
    height: BAND_HEIGHT,
    color: rgb(1, 1, 1),
  });
  page.drawLine({
    start: { x: 0, y: top - BAND_HEIGHT },
    end: { x: width, y: top - BAND_HEIGHT },
    thickness: 0.5,
    color: rgb(0.8, 0.8, 0.8),
  });

  const size = 10;
  const y = top - BAND_HEIGHT + (BAND_HEIGHT - size) / 2 + 1;
  const text = fitText(label, bold, size, width - BAND_PAD * 2);
  page.drawText(text, { x: BAND_PAD, y, size, font: bold, color: rgb(0.07, 0.07, 0.07) });
  void regular;
}

/** Append each attachment's pages after `invoiceBytes`, stamping a banner on
 *  its first page. Returns the merged PDF bytes. */
export async function mergeWithAnnexes(
  invoiceBytes: Uint8Array,
  attachments: Attachment[],
): Promise<Uint8Array> {
  const out = await PDFDocument.load(invoiceBytes);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const regular = await out.embedFont(StandardFonts.Helvetica);

  for (const a of attachments) {
    try {
      const src = await PDFDocument.load(await bytesOf(a), { ignoreEncryption: true });
      const indices = src.getPageIndices();
      const pages = await out.copyPages(src, indices);
      pages.forEach((page, i) => {
        out.addPage(page);
        if (i === 0) {
          stampBanner(page, `Annex ${a.letter} — ${a.title || a.fileName}`, bold, regular);
        }
      });
    } catch (err) {
      throw new Error(
        `Failed to append annex ${a.letter} (${a.fileName}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  return out.save();
}

/** A standalone bundle of just the annexes (each first page stamped). */
export async function annexBundle(attachments: Attachment[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const regular = await out.embedFont(StandardFonts.Helvetica);

  for (const a of attachments) {
    const src = await PDFDocument.load(await bytesOf(a), { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((page, i) => {
      out.addPage(page);
      if (i === 0) {
        stampBanner(page, `Annex ${a.letter} — ${a.title || a.fileName}`, bold, regular);
      }
    });
  }

  return out.save();
}
