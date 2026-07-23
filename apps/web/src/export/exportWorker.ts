import "./workerShim";
import { exportInvoiceFiles, type ExportedFile, type PdfExportMode } from "@invoice-maker/pdf";
import type { Invoice } from "@invoice-maker/core";

export interface ExportRequest {
  invoice: Invoice;
  mode: PdfExportMode;
}

export type ExportResponse =
  | { ok: true; files: ExportedFile[] }
  | { ok: false; error: string };

self.onmessage = async (e: MessageEvent<ExportRequest>) => {
  try {
    const files = await exportInvoiceFiles(e.data.invoice, e.data.mode);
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
