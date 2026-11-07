/// <reference lib="webworker" />
import { broadcastTransport, Engine, serveAsLeader, type IssueRenderer } from "@inevoice/engine";
import { IndexedDbStorage } from "@inevoice/storage/v3";
import { ENGINE_CHANNEL, ENGINE_LOCK, NEXT_DATABASE } from "./names";

/**
 * The engine's worker. Every tab starts one; each waits for the engine lock,
 * and only its holder opens the library and serves — one engine per origin.
 * When that tab closes, the lock passes to the next worker in line, which
 * opens the library and announces itself; the views resubscribe.
 */
const scope = self as unknown as DedicatedWorkerGlobalScope;
const name = `w${crypto.getRandomValues(new Uint32Array(2)).join("")}`.slice(0, 40);

/**
 * Issuing renders the PDF here, from the same design and record view as the
 * page. Typst (WASM, fonts) loads on the first issue only, and stays.
 */
let renderer: ReturnType<typeof startRenderer> | undefined;
function startRenderer() {
  return Promise.all([import("@inevoice/render/host"), import("@inevoice/document"), import("@inevoice/pdf/document")]).then(
    async ([render, doc, pdf]) => ({ ...(await render.startBundledRenderer()), doc, pdf }),
  );
}
const issueRenderer: IssueRenderer = {
  async render(document, totals, annexes) {
    renderer ??= startRenderer();
    const { host, fonts, doc, pdf: files } = await renderer;
    const design = doc.starterDesign(document.designId);
    const { data } = doc.recordView(document, totals, { mode: "print" });
    const pages = await host.pdf(JSON.stringify(design), JSON.stringify(data));
    // Stored as sent: the document's pages, then its annexes, stamped.
    const sent = await files.sentPdf(new Uint8Array(pages), document.language, annexes);
    return {
      pdf: new Uint8Array(sent),
      design: { designId: document.designId, design: JSON.parse(JSON.stringify(design)) },
      fonts: fonts.map((f) => ({
        bytes: new Uint8Array(f.bytes),
        mediaType: "font/ttf" as const,
        originalName: decodeURIComponent(f.url.split("/").pop()!.split("?")[0]!).replace(/-[A-Za-z0-9_]{8}\.ttf$/, ".ttf"),
      })),
    };
  },
};

void serveAsLeader({
  locks: scope.navigator.locks as never,
  lockName: ENGINE_LOCK,
  transport: broadcastTransport(ENGINE_CHANNEL),
  name,
  start: () => Engine.open({ storage: new IndexedDbStorage(NEXT_DATABASE), appVersion: __APP_VERSION__, issueRenderer }),
  onInvalid: (message, reason) => console.error("[engine] dropped an invalid message", reason, message),
  onError: (err) => console.error("[engine] could not start", err),
});
