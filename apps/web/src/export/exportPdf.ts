import type { PdfExportMode } from "@invoice-maker/pdf";
import type { Invoice } from "@invoice-maker/core";
import { downloadAllBytes, loadAnnexBytes } from "../data";
import type { ExportRequest, ExportResponse } from "./exportWorker";

/** Render in a Web Worker (keeps the editor responsive) and download the file(s). */
export async function exportInvoicePdf(
  invoice: Invoice,
  mode: PdfExportMode = "merged",
): Promise<void> {
  // Read here because the worker cannot: it has no storage of its own.
  const annexBytes = await loadAnnexBytes(invoice.id);

  const files = await new Promise<ExportResponse & { ok: true }>((resolve, reject) => {
    const worker = new Worker(new URL("./exportWorker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (e: MessageEvent<ExportResponse>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage({ invoice, annexBytes, mode } satisfies ExportRequest);
  });

  // The object URL used to be revoked in the same tick as the click, which
  // cancels the download in Chrome, and both files of a "separate" export
  // fired at once, which browsers drop as a burst. The download adapter owns
  // both timings now.
  await downloadAllBytes(files.files);
}
