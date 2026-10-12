import type { PdfExportMode } from "@invoice-maker/pdf";
import type { Invoice } from "@invoice-maker/core";
import { downloadAllBytes, loadAnnexBytes } from "../data";
import { renderExport } from "./pdfJobs";

/** Render in the PDF worker (keeps the editor responsive) and download the file(s). */
export async function exportInvoicePdf(
  invoice: Invoice,
  mode: PdfExportMode = "merged",
): Promise<void> {
  // Read here because the worker cannot: it has no storage of its own.
  const annexBytes = await loadAnnexBytes(invoice.id);
  const files = await renderExport({ invoice, annexBytes }, mode);

  // The object URL used to be revoked in the same tick as the click, which
  // cancels the download in Chrome, and both files of a "separate" export
  // fired at once, which browsers drop as a burst. The download adapter owns
  // both timings now.
  await downloadAllBytes(files);
}
