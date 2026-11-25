import type { DesignSnapshot, DocumentTotals, IssuedDocument } from "@inevoice/core";
import type { Design } from "@inevoice/document/design";

/**
 * Issuing's renderer: the PDF a document is sent as, made where the engine
 * runs — the web's engine worker, the desktop's utility process — from the
 * same design (the draft's own, as the page showed it) and record view as
 * the page, by the same Typst build (WASM). The engine's `IssueRenderer`,
 * written once for both hosts.
 *
 * Typst, the fonts and pdf-lib load on the first issue only, and stay: an
 * engine that never issues never pays for them.
 */
export function createIssueRenderer(options: {
  /** The user's languages, best first: they choose the Han font when the countries do not. */
  languages: () => readonly string[];
  /**
   * The app's files (fonts, and the WASM when `wasm` is "bytes") by the URL
   * the bundle gave them. Default: `fetch`.
   */
  fetchBytes?: (url: string) => Promise<Uint8Array>;
  /** How the WASM is loaded: streamed from its URL (a browser), or as bytes from `fetchBytes` (Node has no URL to stream from). */
  wasm?: "url" | "bytes";
}) {
  let loaded: ReturnType<typeof load> | undefined;
  function load() {
    return Promise.all([import("./host-entry"), import("@inevoice/document"), import("@inevoice/document/qr"), import("@inevoice/pdf")]).then(
      ([render, doc, qr, pdf]) => ({
        render,
        pdfRenderer: render.createPdfRenderer(options.fetchBytes, { wasm: options.wasm ?? "url" }),
        doc,
        qr,
        pdf,
      }),
    );
  }
  return {
    async render(
      document: IssuedDocument,
      totals: DocumentTotals,
      annexes: Array<{ title: string; fileName: string; bytes: Uint8Array }>,
      design: Design,
      images: Array<{ hash: string; path: string; bytes: Uint8Array }>,
    ) {
      loaded ??= load();
      const { render, pdfRenderer, doc, qr, pdf: files } = await loaded;
      // The design's images are its own by now (issuing froze the logo and signature into pictures).
      const { data } = doc.recordView(document, totals, {
        mode: "print",
        images: Object.fromEntries(images.map((i) => [i.hash, i.path])),
        qr: { kinds: doc.qrKinds(design), draw: (text) => qr.qrSvg(text).svg },
      });
      // The same font choice as the page made (the fonts loaded on demand).
      const prefer = render.hanPreference([document.buyer?.address.country, document.seller.address.country], options.languages());
      const { pdf: pages, fonts } = await pdfRenderer.pdf(JSON.stringify(design), JSON.stringify(data), prefer, images);
      // Stored as sent: the document's pages, then its annexes, stamped — in
      // the Inter 600 this renderer has loaded already (in a Node bundle the
      // PDF module cannot find its own copy).
      const banner = fonts.find((f) => f.name === "Inter-600.ttf")?.bytes;
      const sent = await files.sentPdf(new Uint8Array(pages), document.language, annexes, banner);
      return {
        pdf: new Uint8Array(sent),
        design: { designId: document.designId, design: JSON.parse(JSON.stringify(design)) } as DesignSnapshot,
        fonts: fonts.map((f) => ({
          bytes: new Uint8Array(f.bytes),
          mediaType: f.name.endsWith(".otf") ? ("font/otf" as const) : ("font/ttf" as const),
          originalName: f.name,
        })),
      };
    },
  };
}
