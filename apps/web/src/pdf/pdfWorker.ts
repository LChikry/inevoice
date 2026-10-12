import "./workerShim";
import { exportInvoiceFiles, invoicePageCount } from "@invoice-maker/pdf";
import type { PdfJobs } from "./protocol";
import type { JobReply, JobRequest } from "./workerClient";

/**
 * The PDF worker: everything that needs react-pdf runs here, off the main
 * thread and out of the main bundle. It does two jobs — exporting an invoice,
 * and counting its pages for the editor's preview — and answers each request
 * by id (see workerClient.ts).
 */

const scope = self as unknown as Worker;

async function run(
  request: JobRequest<PdfJobs>,
): Promise<{ output: unknown; transfer: Transferable[] }> {
  switch (request.kind) {
    case "export": {
      const { mode, ...portable } = request.input;
      const files = await exportInvoiceFiles(portable, mode);
      // Hand the bytes over rather than copy them back.
      return { output: files, transfer: files.map((f) => f.bytes.buffer as ArrayBuffer) };
    }
    case "pageCount":
      return { output: await invoicePageCount(request.input), transfer: [] };
  }
}

// One job at a time. Messages can arrive while a render is still awaiting, and
// two renders interleaved on one thread would only contend with each other.
let queue: Promise<void> = Promise.resolve();

self.onmessage = (e: MessageEvent<JobRequest<PdfJobs>>) => {
  const request = e.data;
  queue = queue.then(async () => {
    try {
      const { output, transfer } = await run(request);
      scope.postMessage({ id: request.id, ok: true, output } satisfies JobReply, transfer);
    } catch (err) {
      scope.postMessage({
        id: request.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      } satisfies JobReply);
    }
  });
};
