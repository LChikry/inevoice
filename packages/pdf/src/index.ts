// Export pipeline: react-pdf render → pdf-lib merge/stamp. Runs in a Web Worker.

import { pdf, type DocumentProps } from "@react-pdf/renderer";
import { PDFDocument } from "pdf-lib";
import { createElement, type ReactElement } from "react";
import { annexLabel, type Invoice, type PortableInvoice } from "@invoice-maker/core";
import { InvoiceDocument, registerFonts } from "@invoice-maker/templates/pdf";
import { annexBundle, mergeWithAnnexes, type AnnexDocument } from "./merge";

export { mergeWithAnnexes, annexBundle, type AnnexDocument } from "./merge";

/**
 * Render the invoice pages (no annexes) to PDF bytes.
 *
 * Fonts are registered here, not in `InvoiceDocument`: resolving the font
 * source is async (a URL in the browser, a filesystem path in Node) and a
 * render cannot await. This is the only place that renders the document.
 */
export async function renderInvoicePdf(invoice: Invoice): Promise<Uint8Array> {
  await registerFonts();
  const element = createElement(InvoiceDocument, {
    invoice,
  }) as unknown as ReactElement<DocumentProps>;
  const blob = await pdf(element).toBlob();
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * How many pages the invoice itself takes when exported (its annexes aside).
 *
 * It is found by rendering the invoice, because nothing short of that knows:
 * where a page breaks depends on react-pdf's own rules about which blocks may
 * split, which must stay whole, and which get pushed to the next page — rules
 * that a measurement of the editor's HTML cannot reproduce. This is what the
 * editor's page preview shows (ADR-0011).
 */
export async function invoicePageCount(invoice: Invoice): Promise<number> {
  const bytes = await renderInvoicePdf(invoice);
  return (await PDFDocument.load(bytes)).getPageCount();
}

export type PdfExportMode = "merged" | "separate";

export interface ExportedFile {
  fileName: string;
  bytes: Uint8Array;
}

function baseName(invoice: Invoice): string {
  return `INV ${invoice.number ?? invoice.id.slice(0, 8)}`;
}

export function invoiceFileName(invoice: Invoice): string {
  return `${baseName(invoice)}.pdf`;
}

/**
 * The invoice's annexes as documents to append, each with the banner it gets.
 * Lettered by position and worded in the invoice's language, so the banner on
 * an annex always agrees with the citation and the footer index that point at it.
 */
function annexDocuments({ invoice, annexBytes }: PortableInvoice): AnnexDocument[] {
  return invoice.annexes.map((a, i) => {
    const label = annexLabel(invoice.language, i, a);
    const data = annexBytes.get(a.id);
    // Storage never lets an invoice list an annex without its bytes, so this
    // means the caller forgot to pass them — say so rather than drop a page.
    if (!data) throw new Error(`No PDF was supplied for "${label}" (${a.fileName}).`);
    return { label, fileName: a.fileName, data };
  });
}

/**
 * Produce the file(s) for a PDF export choice:
 *  - "merged": one file, invoice pages + stamped annex pages.
 *  - "separate": invoice-only PDF plus an annex-bundle PDF (when annexes exist).
 */
export async function exportInvoiceFiles(
  portable: PortableInvoice,
  mode: PdfExportMode,
): Promise<ExportedFile[]> {
  const { invoice } = portable;
  // Before the render: a missing PDF should fail fast, not after a second of layout.
  const annexes = annexDocuments(portable);
  const invoiceBytes = await renderInvoicePdf(invoice);
  const hasAnnexes = annexes.length > 0;

  if (!hasAnnexes || mode === "separate") {
    const files: ExportedFile[] = [
      { fileName: invoiceFileName(invoice), bytes: invoiceBytes },
    ];
    if (hasAnnexes) {
      files.push({
        fileName: `${baseName(invoice)} — annexes.pdf`,
        bytes: await annexBundle(annexes),
      });
    }
    return files;
  }

  const merged = await mergeWithAnnexes(invoiceBytes, annexes);
  return [{ fileName: invoiceFileName(invoice), bytes: merged }];
}
