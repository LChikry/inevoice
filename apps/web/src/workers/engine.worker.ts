/// <reference lib="webworker" />
import { broadcastTransport, Engine, serveAsLeader, type IssueRenderer } from "@inevoice/engine";
import { BYTES_STORE, IndexedDbStorage } from "@inevoice/storage";
import { DATABASE, ENGINE_CHANNEL, ENGINE_LOCK, OLD_DATABASES } from "../names";

/**
 * The engine's worker. Every tab starts one; each waits for the engine lock,
 * and only its holder opens the library and serves — one engine per origin.
 * When that tab closes, the lock passes to the next worker in line, which
 * opens the library and announces itself; the views resubscribe.
 */
const scope = self as unknown as DedicatedWorkerGlobalScope;
const name = `w${crypto.getRandomValues(new Uint32Array(2)).join("")}`.slice(0, 40);

/**
 * Issuing renders the PDF here, from the same design (the engine's, the
 * draft's own) and record view as the page. Typst (WASM, fonts) loads on the first issue only, and stays.
 */
let renderer: ReturnType<typeof startRenderer> | undefined;
function startRenderer() {
  return Promise.all([import("@inevoice/render/host"), import("@inevoice/document"), import("@inevoice/document/qr"), import("@inevoice/pdf")]).then(
    ([render, doc, qr, pdf]) => ({ render, pdfRenderer: render.createPdfRenderer(), doc, qr, pdf }),
  );
}
const issueRenderer: IssueRenderer = {
  async render(document, totals, annexes, design, images) {
    renderer ??= startRenderer();
    const { render, pdfRenderer, doc, qr, pdf: files } = await renderer;
    // The design's images are its own by now (issuing froze the logo and signature into pictures).
    const { data } = doc.recordView(document, totals, {
      mode: "print",
      images: Object.fromEntries(images.map((i) => [i.hash, i.path])),
      qr: { kinds: doc.qrKinds(design), draw: (text) => qr.qrSvg(text).svg },
    });
    // The same font choice as the page made (the fonts loaded on demand).
    const prefer = render.hanPreference([document.buyer?.address.country, document.seller.address.country], scope.navigator.languages);
    const { pdf: pages, fonts } = await pdfRenderer.pdf(JSON.stringify(design), JSON.stringify(data), prefer, images);
    // Stored as sent: the document's pages, then its annexes, stamped.
    const sent = await files.sentPdf(new Uint8Array(pages), document.language, annexes);
    return {
      pdf: new Uint8Array(sent),
      design: { designId: document.designId, design: JSON.parse(JSON.stringify(design)) },
      fonts: fonts.map((f) => ({
        bytes: new Uint8Array(f.bytes),
        mediaType: f.name.endsWith(".otf") ? ("font/otf" as const) : ("font/ttf" as const),
        originalName: f.name,
      })),
    };
  },
};

/**
 * The databases earlier builds left, deleted before the library opens
 * (PLAN decision 18: nothing is carried over before the first public alpha).
 * Only the engine lock's holder runs this, so no other tab's engine has
 * them open; a v2 tab still open blocks the delete, and the start fails
 * with that said — the app shows it ("could not open your data"). Task A4
 * removes this: from then on, a library is real data.
 */
const V2_STORE = "invoices";
async function clearOldDatabases(): Promise<void> {
  const remove = (name: string) =>
    new Promise<void>((done, fail) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => done();
      req.onerror = () => fail(req.error ?? new Error(`Could not delete ${name}`));
      // An older version of the app is open in another tab and holds it.
      req.onblocked = () => fail(new Error("Inevoice is open in another tab with an older version. Close that tab, then reload this one."));
    });
  for (const name of OLD_DATABASES) await remove(name);
  const db = await new Promise<IDBDatabase>((done, fail) => {
    const req = indexedDB.open(DATABASE);
    req.onsuccess = () => done(req.result);
    req.onerror = () => fail(req.error ?? new Error(`Could not open ${DATABASE}`));
  });
  // v2's database had an "invoices" store and no asset bytes; a library
  // never has the first. Both tests, so nothing else is ever taken for v2.
  const v2 = db.objectStoreNames.contains(V2_STORE) && !db.objectStoreNames.contains(BYTES_STORE);
  db.close();
  if (v2) await remove(DATABASE);
}

void serveAsLeader({
  locks: scope.navigator.locks as never,
  lockName: ENGINE_LOCK,
  transport: broadcastTransport(ENGINE_CHANNEL),
  name,
  start: async () => {
    await clearOldDatabases();
    return Engine.open({ storage: new IndexedDbStorage(DATABASE), appVersion: __APP_VERSION__, issueRenderer });
  },
  onInvalid: (message, reason) => console.error("[engine] dropped an invalid message", reason, message),
  onError: (err) => console.error("[engine] could not start", err),
});
