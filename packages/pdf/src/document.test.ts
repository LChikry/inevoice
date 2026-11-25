import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { annexBanner, draftFiles, issuedFiles, pageCount, sentPdf, splitSentPdf, type ExportAnnex } from "./document";

/** A PDF whose pages are told apart by their sizes: width = a tag. */
async function pdfOf(widths: number[], rotate = 0): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const w of widths) doc.addPage([w, 842]).setRotation(degrees(rotate));
  return doc.save();
}

async function widths(bytes: Uint8Array): Promise<number[]> {
  return (await PDFDocument.load(bytes)).getPages().map((p) => Math.round(p.getSize().width));
}

const annex = async (title: string, ws: number[], fileName = `${title}.pdf`): Promise<ExportAnnex> => ({
  title,
  fileName,
  bytes: await pdfOf(ws),
});

describe("a document's PDF files", () => {
  it("names each annex by its position, in the document's language", () => {
    expect(annexBanner("en", 0, { title: "Site survey", fileName: "s.pdf" })).toBe("Annex A — Site survey");
    expect(annexBanner("fr", 1, { title: "Relevé", fileName: "r.pdf" })).toBe("Annexe B — Relevé");
    expect(annexBanner("en", 26, { title: "  ", fileName: "scan.pdf" })).toBe("Annex AA — scan.pdf");
  });

  it("sends the document's pages, then each annex's, in order", async () => {
    const sent = await sentPdf(await pdfOf([500, 501]), "en", [await annex("A", [600]), await annex("B", [700, 701])]);
    expect(await widths(sent)).toEqual([500, 501, 600, 700, 701]);
  });

  it("stamps the banners in the font it is given, reading no file of its own", async () => {
    // The desktop's issue path (a Node bundle) cannot find the module's own
    // font file: there the font comes from the caller, who has it already.
    const given = new Uint8Array(readFileSync(new URL("../../document/fonts/NotoSans_600SemiBold.ttf", import.meta.url)));
    const sent = await sentPdf(await pdfOf([500]), "en", [await annex("A", [600])], given);
    const doc = await PDFDocument.load(sent);
    const fonts = doc.context
      .enumerateIndirectObjects()
      .map(([, o]) => o)
      .filter((o): o is PDFDict => o instanceof PDFDict && o.get(PDFName.of("Type")) === PDFName.of("Font"))
      .map((f) => String(f.get(PDFName.of("BaseFont"))));
    expect(fonts.some((f) => f.includes("NotoSans"))).toBe(true);
    expect(fonts.some((f) => f.includes("Inter"))).toBe(false);
  });

  it("sends the pages untouched when there is no annex", async () => {
    const pages = await pdfOf([500]);
    expect(await sentPdf(pages, "en", [])).toBe(pages);
  });

  it("gives a draft as one file, or as the document and a file of its annexes", async () => {
    const pages = await pdfOf([500]);
    const annexes = [await annex("A", [600]), await annex("B", [700])];
    const merged = await draftFiles(pages, "en", annexes, "merged", "invoice-draft");
    expect(merged.map((f) => f.fileName)).toEqual(["invoice-draft.pdf"]);
    expect(await widths(merged[0]!.bytes)).toEqual([500, 600, 700]);
    const separate = await draftFiles(pages, "fr", annexes, "separate", "facture");
    expect(separate.map((f) => f.fileName)).toEqual(["facture.pdf", "facture — annexes.pdf"]);
    expect(await widths(separate[1]!.bytes)).toEqual([600, 700]);
    expect(await draftFiles(pages, "en", [], "separate", "x")).toHaveLength(1);
  });

  it("cuts an issued document's stored PDF where its annexes begin, keeping the pages as sent", async () => {
    const sent = await sentPdf(await pdfOf([500, 501, 502]), "en", [await annex("A", [600, 601])]);
    const files = await issuedFiles(sent, 2, "en", "separate", "ACME-26-0001");
    expect(files.map((f) => f.fileName)).toEqual(["ACME-26-0001.pdf", "ACME-26-0001 — annexes.pdf"]);
    expect(await widths(files[0]!.bytes)).toEqual([500, 501, 502]);
    expect(await widths(files[1]!.bytes)).toEqual([600, 601]);
    const merged = await issuedFiles(sent, 2, "en", "merged", "ACME-26-0001");
    expect(merged[0]!.bytes).toBe(sent); // the very file that was stored
  });

  it("refuses to cut where the stored file has no such split", async () => {
    const sent = await pdfOf([500, 600]);
    await expect(splitSentPdf(sent, 2)).rejects.toThrow(/2 pages/);
    await expect(splitSentPdf(sent, 0)).rejects.toThrow();
  });

  it("counts an annex's pages, a rotated one included", async () => {
    expect(await pageCount(await pdfOf([600, 601, 602], 90))).toBe(3);
  });
});
