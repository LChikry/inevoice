import "./workerShim";
import { renderInvoicePdf } from "@invoice-maker/pdf";
import type { Invoice } from "@invoice-maker/core";

export interface ExportRequest {
  invoice: Invoice;
}

export type ExportResponse =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; error: string };

self.onmessage = async (e: MessageEvent<ExportRequest>) => {
  try {
    const bytes = await renderInvoicePdf(e.data.invoice);
    (self as unknown as Worker).postMessage({ ok: true, bytes } satisfies ExportResponse, [
      bytes.buffer as ArrayBuffer,
    ]);
  } catch (err) {
    (self as unknown as Worker).postMessage({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies ExportResponse);
  }
};
