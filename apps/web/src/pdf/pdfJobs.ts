import type { Invoice, PortableInvoice } from "@invoice-maker/core";
import type { ExportedFile, PdfExportMode } from "@invoice-maker/pdf";
import { latestOnly } from "./latestOnly";
import type { PdfJobs } from "./protocol";
import { createWorkerClient } from "./workerClient";

/**
 * The app's side of the PDF worker: two functions, and the worker behind them
 * is nobody else's business. It is started when one of them is first called and
 * shut down after a minute of neither.
 */

const IDLE_SHUTDOWN_MS = 60_000;

const worker = createWorkerClient<PdfJobs>(
  (onMessage, onError) => {
    const w = new Worker(new URL("./pdfWorker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e) => onMessage(e.data);
    w.onerror = (e) => onError(e.message);
    return { post: (message) => w.postMessage(message), close: () => w.terminate() };
  },
  { idleMs: IDLE_SHUTDOWN_MS },
);

/** Render the file(s) of an export. */
export function renderExport(
  invoice: PortableInvoice,
  mode: PdfExportMode,
): Promise<ExportedFile[]> {
  return worker.call("export", { ...invoice, mode });
}

/**
 * How many pages the invoice takes when exported, by rendering it.
 *
 * Made for being called on every edit: only the newest invoice is ever
 * rendered, one at a time. A call overtaken by a newer one resolves to
 * `undefined` — the newer call will answer. Rejects if the render fails.
 */
export const countInvoicePages = latestOnly((invoice: Invoice) =>
  worker.call("pageCount", invoice),
);
