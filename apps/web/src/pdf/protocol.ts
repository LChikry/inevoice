import type { Invoice, PortableInvoice } from "@invoice-maker/core";
import type { ExportedFile, PdfExportMode } from "@invoice-maker/pdf";

/**
 * What the PDF worker can be asked to do. Types only — importing this pulls
 * nothing of react-pdf into the main bundle (invariant 4).
 */
export type PdfJobs = {
  /** Produce the file(s) of an export. The worker has no storage, so the annex bytes come with it. */
  export: { input: PortableInvoice & { mode: PdfExportMode }; output: ExportedFile[] };
  /** How many pages the invoice takes when exported — the editor's page preview. */
  pageCount: { input: Invoice; output: number };
};
