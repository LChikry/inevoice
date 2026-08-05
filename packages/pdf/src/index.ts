// Export pipeline: react-pdf render → pdf-lib merge/stamp. Runs in a Web Worker.

import { pdf, type DocumentProps } from "@react-pdf/renderer";
import { createElement, type ReactElement } from "react";
import type { Invoice } from "@invoice-maker/core";
import { InvoiceDocument, registerFonts } from "@invoice-maker/templates/pdf";
import { annexBundle, mergeWithAnnexes } from "./merge";

export { mergeWithAnnexes, annexBundle } from "./merge";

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
 * Produce the file(s) for a PDF export choice:
 *  - "merged": one file, invoice pages + stamped annex pages.
 *  - "separate": invoice-only PDF plus an annex-bundle PDF (when annexes exist).
 */
export async function exportInvoiceFiles(
  invoice: Invoice,
  mode: PdfExportMode,
): Promise<ExportedFile[]> {
  const invoiceBytes = await renderInvoicePdf(invoice);
  const hasAnnexes = invoice.attachments.length > 0;

  if (!hasAnnexes || mode === "separate") {
    const files: ExportedFile[] = [
      { fileName: invoiceFileName(invoice), bytes: invoiceBytes },
    ];
    if (hasAnnexes) {
      files.push({
        fileName: `${baseName(invoice)} — annexes.pdf`,
        bytes: await annexBundle(invoice.attachments),
      });
    }
    return files;
  }

  const merged = await mergeWithAnnexes(invoiceBytes, invoice.attachments);
  return [{ fileName: invoiceFileName(invoice), bytes: merged }];
}
