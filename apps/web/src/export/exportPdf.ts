import { invoiceFileName } from "@invoice-maker/pdf";
import type { Invoice } from "@invoice-maker/core";
import type { ExportRequest, ExportResponse } from "./exportWorker";

/** Render in a Web Worker (keeps the editor responsive) and download. */
export async function exportInvoicePdf(invoice: Invoice): Promise<void> {
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(new URL("./exportWorker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (e: MessageEvent<ExportResponse>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.bytes);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage({ invoice } satisfies ExportRequest);
  });

  const url = URL.createObjectURL(
    new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = invoiceFileName(invoice);
  a.click();
  URL.revokeObjectURL(url);
}
