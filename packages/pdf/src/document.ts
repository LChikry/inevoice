import { annexLetter, label, type Language } from "@inevoice/core";
import { PDFDocument } from "pdf-lib";
import { annexBundle, mergeWithAnnexes, type AnnexDocument } from "./merge";

/**
 * The PDF files of a v3 document (task P3): its own pages — laid out by
 * Typst, from the same layout as the Page view — then its annexes, each
 * stamped with its banner on its first page. Bytes in, bytes out: no DOM,
 * so it runs in a worker or in Node.
 *
 * **The PDF that is sent.** Issuing stores one file: the document's pages
 * with its annexes appended (`sentPdf`), because that is what goes to the
 * client. An issued document's exports come from that stored file and never
 * from a new render or merge, so they are the very pages that were sent:
 * "merged" is the file itself, "separate" cuts it where the annexes begin
 * (`splitSentPdf`).
 */

/** An annex as the export needs it: its bytes and what its banner says. */
export interface ExportAnnex {
  title: string;
  /** The stored file's name; the banner's fallback for an untitled annex, and named in errors. */
  fileName: string;
  bytes: Uint8Array;
}

export type ExportMode = "merged" | "separate";

export interface ExportFile {
  fileName: string;
  bytes: Uint8Array;
}

/**
 * The banner an annex gets, in the document's language: "Annex A — Site
 * survey", "Annexe B — Relevé". Its letter is its position, as on the page
 * (citations and the annex list), so the three always agree.
 */
export function annexBanner(language: Language, index: number, annex: { title: string; fileName: string }): string {
  return `${label(language, "annex")} ${annexLetter(index)} — ${annex.title.trim() || annex.fileName}`;
}

function annexDocuments(language: Language, annexes: readonly ExportAnnex[]): AnnexDocument[] {
  return annexes.map((a, i) => ({
    label: annexBanner(language, i, a),
    fileName: a.fileName,
    data: new Blob([a.bytes as BlobPart], { type: "application/pdf" }),
  }));
}

/**
 * The document's pages, then each annex stamped: the PDF that is sent. Its
 * pages alone when it has no annex. `bannerFont`: the banners' font (Inter
 * 600) when the caller has it — the issue renderer does, and on the desktop
 * must give it (`mergeWithAnnexes`).
 */
export async function sentPdf(pages: Uint8Array, language: Language, annexes: readonly ExportAnnex[], bannerFont?: Uint8Array): Promise<Uint8Array> {
  if (annexes.length === 0) return pages;
  return mergeWithAnnexes(pages, annexDocuments(language, annexes), bannerFont);
}

/**
 * A draft's files: rendered now, from what the draft holds. "separate"
 * gives the document alone and, when it has annexes, a second file of them;
 * a document without annexes is one file in either mode.
 */
export async function draftFiles(
  pages: Uint8Array,
  language: Language,
  annexes: readonly ExportAnnex[],
  mode: ExportMode,
  baseName: string,
): Promise<ExportFile[]> {
  if (annexes.length === 0) return [{ fileName: `${baseName}.pdf`, bytes: pages }];
  if (mode === "merged") return [{ fileName: `${baseName}.pdf`, bytes: await sentPdf(pages, language, annexes) }];
  return [
    { fileName: `${baseName}.pdf`, bytes: pages },
    { fileName: `${baseName} — ${label(language, "annexes").toLowerCase()}.pdf`, bytes: await annexBundle(annexDocuments(language, annexes)) },
  ];
}

/**
 * An issued document's files, from the PDF stored when it was issued.
 * "separate" cuts it after its own pages: the annexes are the last
 * `annexPages` pages (their stored files' page counts, summed).
 */
export async function issuedFiles(
  sent: Uint8Array,
  annexPages: number,
  language: Language,
  mode: ExportMode,
  baseName: string,
): Promise<ExportFile[]> {
  if (annexPages === 0 || mode === "merged") return [{ fileName: `${baseName}.pdf`, bytes: sent }];
  const { document, annexes } = await splitSentPdf(sent, annexPages);
  return [
    { fileName: `${baseName}.pdf`, bytes: document },
    { fileName: `${baseName} — ${label(language, "annexes").toLowerCase()}.pdf`, bytes: annexes },
  ];
}

/** The stored PDF cut in two where its last `annexPages` pages begin. */
export async function splitSentPdf(sent: Uint8Array, annexPages: number): Promise<{ document: Uint8Array; annexes: Uint8Array }> {
  const src = await PDFDocument.load(sent, { updateMetadata: false });
  const total = src.getPageCount();
  if (!Number.isInteger(annexPages) || annexPages <= 0 || annexPages >= total) {
    throw new Error(`The stored PDF has ${total} pages; its annexes cannot take ${annexPages} of them`);
  }
  const part = async (indices: number[]) => {
    const out = await PDFDocument.create({ updateMetadata: false });
    for (const page of await out.copyPages(src, indices)) out.addPage(page);
    return out.save();
  };
  const own = total - annexPages;
  return {
    document: await part(Array.from({ length: own }, (_, i) => i)),
    annexes: await part(Array.from({ length: annexPages }, (_, i) => own + i)),
  };
}

/** How many pages a PDF has (an annex's, to know where it starts in the sent file). */
export async function pageCount(bytes: Uint8Array): Promise<number> {
  return (await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).getPageCount();
}
