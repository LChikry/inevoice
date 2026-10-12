import { mkdir, writeFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PDFRawStream, degrees } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import {
  addAnnex,
  moveAnnex,
  newAnnex,
  newInvoice,
  type Invoice,
  type LineItem,
  type PortableInvoice,
} from "@invoice-maker/core";
import {
  exportInvoiceFiles,
  invoicePageCount,
  mergeWithAnnexes,
  renderInvoicePdf,
  type AnnexDocument,
} from "./index";

/**
 * The export test that had never existed.
 *
 * Everything else in this package builds its input with pdf-lib and asserts
 * against pdf-lib — which proves the merge/stamp step and nothing about the
 * artifact a user actually receives. This one renders the real react-pdf
 * document, merges real annexes into it, and reads the result back with pdf.js:
 * page count, page order, and the banner text as a reader sees it.
 *
 * It runs in Node because `packages/templates/src/pdf/fonts.ts` resolves its
 * font source per environment. Before that, `new URL(...).href` handed react-pdf
 * a `file://` URL and Node's `fetch` refused it, so this could only ever have
 * been checked by hand in a browser — and never was.
 *
 * It also writes what it rendered to `packages/pdf/.artifacts/` (gitignored),
 * so the banners can be looked at rather than only asserted about.
 */

const ARTIFACTS = new URL("../.artifacts/", import.meta.url);

async function saveArtifact(name: string, bytes: Uint8Array): Promise<void> {
  await mkdir(ARTIFACTS, { recursive: true });
  await writeFile(new URL(name, ARTIFACTS), bytes);
}

/** A PDF whose page sizes act as labels, so page order is assertable. */
async function annexBytes(
  pages: Array<{ size: [number, number]; rotate?: number }>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const p of pages) {
    const page = doc.addPage(p.size);
    if (p.rotate) page.setRotation(degrees(p.rotate));
  }
  return doc.save();
}

async function annex(
  id: string,
  letter: string,
  title: string,
  pages: Array<{ size: [number, number]; rotate?: number }>,
): Promise<AnnexDocument> {
  const bytes = await annexBytes(pages);
  return {
    label: `Annex ${letter} — ${title}`,
    fileName: `${id}.pdf`,
    data: new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }),
  };
}

function item(i: number): LineItem {
  return {
    id: `item-${i}`,
    title: `Instrumentation run ${String(i + 1).padStart(2, "0")}`,
    ...(i % 3 === 0 ? { description: "Includes calibration and on-site verification." } : {}),
    qty: 1 + (i % 4),
    unitPrice: 45000 + i * 1500,
    taxPct: i % 2 === 0 ? 20 : 0,
    annexRefs: [],
  };
}

/** Deliberately Unicode-heavy: invariant 7 says no title can fail an export. */
function fixture(): Invoice {
  return newInvoice(undefined, {
    number: "LS-001",
    currency: "MAD",
    issueDate: "2026-03-14",
    from: { name: "Kestrel Labs SARL", address: "Rabat, Morocco" },
    billTo: { name: "Łódź Systems", address: "Łódź, Poland" },
    // Enough rows to flow past one A4 page, so the page count is not trivially 1.
    items: Array.from({ length: 26 }, (_, i) => item(i)),
    discount: { kind: "pct", value: 7.5 },
    paid: 250000,
  });
}

async function pageSizes(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => {
    const { width, height } = p.getSize();
    return `${Math.round(width)}x${Math.round(height)}`;
  });
}

/** Text per page, as pdf.js reads it — i.e. as a reader or a grep would. */
async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  try {
    const texts: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      texts.push(content.items.map((i) => ("str" in i ? i.str : "")).join(""));
    }
    return texts;
  } finally {
    await task.destroy();
  }
}

interface EmbeddedFont {
  glyphForCodePoint(cp: number): { path: { commands: unknown[] } };
}

/**
 * The first embedded font program in a PDF, parsed.
 *
 * Text extraction reads the ToUnicode CMap, which stays correct even when the
 * outlines are missing — so it cannot tell a legible banner from an invisible
 * one. This looks at the glyphs themselves.
 */
function embeddedFont(doc: PDFDocument): EmbeddedFont | undefined {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    try {
      const font = fontkit.create(Buffer.from(inflateSync(Buffer.from(obj.getContents()))));
      // A subsetted program has no cmap, so codepoint lookup throws.
      (font as unknown as EmbeddedFont).glyphForCodePoint(65);
      return font as unknown as EmbeddedFont;
    } catch {
      // Not a font program, or not one that can be read back. Keep looking.
    }
  }
  return undefined;
}

describe("a real exported invoice", () => {
  let invoiceOnly: Uint8Array;

  beforeAll(async () => {
    invoiceOnly = await renderInvoicePdf(fixture());
    await saveArtifact("invoice.pdf", invoiceOnly);
  }, 60_000);

  it("renders A4 pages that pdf.js can read", async () => {
    expect(await pageSizes(invoiceOnly)).toEqual(["595x842", "595x842"]);

    const texts = await pageTexts(invoiceOnly);
    expect(texts[0]).toContain("LS-001");
    expect(texts[0]).toContain("Łódź Systems");
    expect(texts.join("")).toContain("Instrumentation run 26");
  }, 60_000);

  it("counts its own pages — the number the editor's preview shows", async () => {
    // The fixture's 26 rows flow onto a second page; a new invoice is one page.
    expect(await invoicePageCount(fixture())).toBe((await pageSizes(invoiceOnly)).length);
    expect(await invoicePageCount(fixture())).toBe(2);
    expect(await invoicePageCount(newInvoice())).toBe(1);
  }, 60_000);

  it("embeds Inter rather than silently falling back to Helvetica", async () => {
    // `registerFonts()` is now a precondition of rendering `InvoiceDocument`
    // (it resolves its source asynchronously). Dropping the await would not
    // fail anything else: react-pdf just substitutes Helvetica.
    const raw = new TextDecoder("latin1").decode(invoiceOnly);
    expect(raw).toMatch(/\/BaseFont\s*\/[A-Z]{6}\+Inter/);
    expect(raw).not.toMatch(/\/BaseFont\s*\/Helvetica/);
  });

  it("keeps invoice pages first, then annexes in the order given", async () => {
    const merged = await mergeWithAnnexes(invoiceOnly, [
      await annex("survey", "A", "Łódź site survey", [
        { size: [400, 400] },
        { size: [401, 401] },
      ]),
      await annex("timesheet", "B", "Ωμέγα timesheet", [{ size: [300, 300] }]),
    ]);
    await saveArtifact("invoice-with-annexes.pdf", merged);

    expect(await pageSizes(merged)).toEqual([
      "595x842",
      "595x842",
      "400x400",
      "401x401",
      "300x300",
    ]);
  }, 60_000);

  it("stamps a banner on each annex's first page, and only there", async () => {
    const merged = await mergeWithAnnexes(invoiceOnly, [
      await annex("survey", "A", "Łódź site survey", [
        { size: [400, 400] },
        { size: [401, 401] },
      ]),
      await annex("timesheet", "B", "Ωμέγα timesheet", [{ size: [300, 300] }]),
    ]);

    const texts = await pageTexts(merged);
    expect(texts[2]).toBe("Annex A — Łódź site survey");
    // The annex's own second page carries no banner — a header on every page
    // of a 40-page scan would be noise.
    expect(texts[3]).toBe("");
    expect(texts[4]).toBe("Annex B — Ωμέγα timesheet");
  }, 60_000);

  it("embeds banner glyphs that can actually be drawn", async () => {
    // The bug this whole file exists to have caught: pdf-lib's subsetter
    // emitted a font program with no usable outlines, so every banner rendered
    // as a scatter of a few letters — "Annex A — Łódź site survey" came out as
    // "nn s s r" in pdf.js, poppler and Preview alike. `getTextContent()` was
    // right the entire time, so no amount of text assertion would find it.
    const merged = await mergeWithAnnexes(invoiceOnly, [
      await annex("survey", "A", "Łódź site survey", [{ size: [400, 400] }]),
    ]);

    const font = embeddedFont(await PDFDocument.load(merged));
    expect(font, "no readable font program embedded for the banner").toBeDefined();
    for (const ch of "Annex A — Łódź site survey") {
      if (ch === " ") continue;
      const commands = font!.glyphForCodePoint(ch.codePointAt(0)!).path.commands;
      expect(commands.length, `no outline for ${JSON.stringify(ch)}`).toBeGreaterThan(0);
    }
  }, 60_000);

  it("stamps a rotated annex along its visual top edge", async () => {
    const merged = await mergeWithAnnexes(invoiceOnly, [
      await annex("rotated", "A", "Timesheet Q1 — rotated scan", [
        { size: [595, 842], rotate: 90 },
      ]),
    ]);
    await saveArtifact("invoice-with-rotated-annex.pdf", merged);

    const doc = await PDFDocument.load(merged);
    expect(doc.getPage(2).getRotation().angle).toBe(90);
    expect((await pageTexts(merged))[2]).toBe("Annex A — Timesheet Q1 — rotated scan");
  }, 60_000);
});

/**
 * `exportInvoiceFiles` is what the export worker calls, and it is the only path
 * on which the invoice *lists* its annexes — so it is the only one where the
 * three places a letter appears can be checked against each other: the
 * superscript citation after an item title, the annex index in the footer, and
 * the banner stamped on the annex itself. The tests above merge annexes into an
 * invoice that does not know about them, which exercises none of that.
 */
describe("exportInvoiceFiles", () => {
  /** Whitespace-normalised, so letter-spacing and run boundaries do not matter. */
  async function readable(bytes: Uint8Array): Promise<string[]> {
    return (await pageTexts(bytes)).map((t) => t.replace(/\s+/g, " ").trim());
  }

  /** LS-001 with two annexes on the record; items 1 and 4 cite them. */
  async function withAnnexes(language: Invoice["language"] = "en"): Promise<PortableInvoice> {
    const invoice = { ...fixture(), language };
    const annexBytesById = new Map<string, Blob>();
    const attach = async (
      title: string,
      fileName: string,
      pages: Array<{ size: [number, number] }>,
    ) => {
      const bytes = await annexBytes(pages);
      const data = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
      const annex = newAnnex({ title, fileName, data });
      annexBytesById.set(annex.id, data);
      addAnnex(invoice, annex);
      return annex.id;
    };
    const surveyId = await attach("Łódź site survey", "site-survey.pdf", [
      { size: [400, 400] },
      { size: [401, 401] },
    ]);
    const timesheetId = await attach("Timesheet Q1", "timesheet-q1.pdf", [{ size: [300, 300] }]);
    invoice.items[0]!.annexRefs = [surveyId];
    invoice.items[3]!.annexRefs = [surveyId, timesheetId];
    return { invoice, annexBytes: annexBytesById };
  }

  it("merged: citations, footer index and banners agree on the letters", async () => {
    const files = await exportInvoiceFiles(await withAnnexes(), "merged");
    expect(files.map((f) => f.fileName)).toEqual(["INV LS-001.pdf"]);

    const bytes = files[0]!.bytes;
    await saveArtifact("export-merged.pdf", bytes);
    expect(await pageSizes(bytes)).toEqual(["595x842", "595x842", "400x400", "401x401", "300x300"]);

    const pages = await readable(bytes);
    const invoiceText = `${pages[0]} ${pages[1]}`;
    expect(invoiceText).toContain("Instrumentation run 01 [A]");
    expect(invoiceText).toContain("Instrumentation run 04 [A] [B]");
    expect(invoiceText).toContain("A Łódź site survey B Timesheet Q1");
    expect(pages.slice(2)).toEqual(["Annex A — Łódź site survey", "", "Annex B — Timesheet Q1"]);
  }, 60_000);

  it("separate: the invoice alone, plus a stamped bundle of its annexes", async () => {
    const files = await exportInvoiceFiles(await withAnnexes(), "separate");
    expect(files.map((f) => f.fileName)).toEqual(["INV LS-001.pdf", "INV LS-001 — annexes.pdf"]);

    expect(await pageSizes(files[0]!.bytes)).toEqual(["595x842", "595x842"]);
    // The invoice still cites and indexes annexes that travel in the other file.
    expect((await readable(files[0]!.bytes)).join(" ")).toContain("Instrumentation run 01 [A]");

    expect(await pageSizes(files[1]!.bytes)).toEqual(["400x400", "401x401", "300x300"]);
    expect(await readable(files[1]!.bytes)).toEqual([
      "Annex A — Łódź site survey",
      "",
      "Annex B — Timesheet Q1",
    ]);
  }, 60_000);

  it("re-letters all three places when the annexes are reordered", async () => {
    const portable = await withAnnexes();
    moveAnnex(portable.invoice, portable.invoice.annexes[1]!.id, -1);

    const [file] = await exportInvoiceFiles(portable, "merged");
    const pages = await readable(file!.bytes);
    const invoiceText = `${pages[0]} ${pages[1]}`;

    // The timesheet is now A. Item 1 cites only the survey, which became B.
    expect(invoiceText).toContain("Instrumentation run 01 [B]");
    expect(invoiceText).toContain("Instrumentation run 04 [A] [B]");
    expect(invoiceText).toContain("A Timesheet Q1 B Łódź site survey");
    expect(await pageSizes(file!.bytes)).toEqual([
      "595x842",
      "595x842",
      "300x300",
      "400x400",
      "401x401",
    ]);
    expect(pages.slice(2)).toEqual(["Annex A — Timesheet Q1", "Annex B — Łódź site survey", ""]);
  }, 60_000);

  it("words the banner in the invoice's language, like the footer index", async () => {
    // The banner used to be a hardcoded "Annex" — so a French invoice had
    // "Pièces jointes" in its footer and English stamped on the annexes.
    const [file] = await exportInvoiceFiles(await withAnnexes("fr"), "merged");
    const pages = await readable(file!.bytes);
    expect(pages.slice(2)).toEqual([
      "Pièce jointe A — Łódź site survey",
      "",
      "Pièce jointe B — Timesheet Q1",
    ]);
  }, 60_000);

  it("exports a single file when the invoice has no annexes, whatever the mode", async () => {
    for (const mode of ["merged", "separate"] as const) {
      const files = await exportInvoiceFiles({ invoice: fixture(), annexBytes: new Map() }, mode);
      expect(files.map((f) => f.fileName)).toEqual(["INV LS-001.pdf"]);
    }
  }, 60_000);

  it("fails by name when an annex's PDF was not passed in", async () => {
    const { invoice } = await withAnnexes();
    await expect(exportInvoiceFiles({ invoice, annexBytes: new Map() }, "merged")).rejects.toThrow(
      /No PDF was supplied for "Annex A — Łódź site survey" \(site-survey\.pdf\)/,
    );
  });
});
