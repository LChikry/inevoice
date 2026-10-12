import "./workerShim";
import { exportInvoiceFiles, type ExportedFile, type PdfExportMode } from "@invoice-maker/pdf";
import type { PortableInvoice } from "@invoice-maker/core";

/**
 * The worker has no storage, so it cannot fetch annex PDFs itself: the main
 * thread reads them and posts them alongside the invoice. Blobs cross the
 * boundary as handles, not copies.
 */
export interface ExportRequest extends PortableInvoice {
  mode: PdfExportMode;
}

export type ExportResponse =
  | { ok: true; files: ExportedFile[] }
  | { ok: false; error: string };

self.onmessage = async (e: MessageEvent<ExportRequest>) => {
  try {
    const { mode, ...portable } = e.data;
    const files = await exportInvoiceFiles(portable, mode);
    (self as unknown as Worker).postMessage(
      { ok: true, files } satisfies ExportResponse,
      files.map((f) => f.bytes.buffer as ArrayBuffer),
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies ExportResponse);
  }
};
