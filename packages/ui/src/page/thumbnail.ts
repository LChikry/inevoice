/**
 * First-page annex thumbnails.
 *
 * pdf.js is loaded lazily (F12). It used to be a static import reached from
 * AnnexPanel → EditorPage → App, which put the whole library in the app's main
 * chunk for every visitor, including anyone who never opens an invoice with an
 * annex. It is only needed once a PDF is actually attached.
 */

type PdfJs = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfJs> | undefined;

function loadPdfjs(): Promise<PdfJs> {
  pdfjsPromise ??= (async () => {
    const [pdfjs, workerUrl] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url").then((m) => m.default),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    return pdfjs;
  })();
  return pdfjsPromise;
}

/** Render the first page of a PDF to a PNG data URL for the annex panel. */
export async function firstPageThumbnail(data: Uint8Array, maxWidth = 160): Promise<string> {
  const pdfjs = await loadPdfjs();
  // pdf.js transfers/detaches the buffer, so hand it a private copy.
  const task = pdfjs.getDocument({ data: data.slice() });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = maxWidth / base.width;
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");

    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL("image/png");
  } finally {
    void task.destroy();
  }
}
