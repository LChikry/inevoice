/**
 * A tiny hand-rolled PDF writer, for dev fixtures only.
 *
 * Deliberately does not use pdf-lib: this module is dynamically imported under
 * `import.meta.env.DEV` and must not pull a PDF library anywhere near the
 * production bundle. Everything it emits is ASCII, so string length is byte
 * length and the xref offsets are just running character counts.
 */

export interface FixturePage {
  text: string;
  /** Page rotation in degrees; 90 exercises the rotated-annex banner path. */
  rotate?: 0 | 90 | 180 | 270;
}

function escapeText(s: string): string {
  // Only what a PDF literal string needs, and only ASCII survives — the
  // fixture's non-Latin titles live on the invoice, not inside these pages.
  return s
    .replace(/[\\()]/g, "\\$&")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
    .replace(/[^\x20-\x7e]/g, "?");
}

export function makePdf(pages: readonly FixturePage[]): Uint8Array {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) - 1;

  // 1 catalog, 2 page tree, then per page: page object + content stream.
  const pagesObjNum = 2;
  const fontObjNum = 3;
  const firstPageObj = 4;

  const kids = pages.map((_, i) => `${firstPageObj + i * 2} 0 R`).join(" ");

  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  pages.forEach((page, i) => {
    const contentObj = firstPageObj + i * 2 + 1;
    const rotate = page.rotate ? ` /Rotate ${page.rotate}` : "";
    add(
      `<< /Type /Page /Parent ${pagesObjNum} 0 R /MediaBox [0 0 595 842]${rotate} ` +
        `/Resources << /Font << /F1 ${fontObjNum} 0 R >> >> /Contents ${contentObj} 0 R >>`,
    );
    const stream = `BT /F1 18 Tf 60 740 Td (${escapeText(page.text)}) Tj ET`;
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefAt = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;

  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i);
  return bytes;
}
