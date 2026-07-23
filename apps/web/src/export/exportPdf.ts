import type { PdfExportMode } from "@invoice-maker/pdf";
import type { Invoice } from "@invoice-maker/core";
import type { ExportRequest, ExportResponse } from "./exportWorker";

function download(fileName: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(
    new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/** Render in a Web Worker (keeps the editor responsive) and download the file(s). */
export async function exportInvoicePdf(
  invoice: Invoice,
  mode: PdfExportMode = "merged",
): Promise<void> {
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
    worker.postMessage({ invoice, mode } satisfies ExportRequest);
  });

  for (const file of files.files) download(file.fileName, file.bytes);
}
