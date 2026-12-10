import { contextBridge, ipcRenderer } from "electron";
import {
  ENGINE_PORT_MESSAGE,
  IPC,
  isFailureMessage,
  isLibraryStatus,
  isOutcome,
  isSettleId,
  isSnapshotId,
  type DesktopBridge,
} from "../shared/bridge";
import type { ComputerLibrary, LibraryStatus, Outcome } from "../shared/library";

/**
 * The preload (sandboxed, isolated from the page): the one door between
 * the page and main, as `window.inevoice`. It exposes functions, never an
 * Electron object or `ipcRenderer`, and checks what main sends before
 * passing it on.
 *
 * The engine's port cannot cross `contextBridge`; it is handed to the page
 * with `window.postMessage` to this window's own origin, which only this
 * window's scripts — the app's — can hear.
 */

ipcRenderer.on(IPC.enginePort, (event) => {
  const port = event.ports[0];
  if (!port) return;
  window.postMessage({ type: ENGINE_PORT_MESSAGE }, window.location.origin, [port]);
});

const platform = process.platform === "darwin" || process.platform === "win32" ? process.platform : "linux";

/** An invoke whose answer is an `Outcome`; anything else main could send is a failure, said. */
async function outcomeOf(channel: string, ...args: unknown[]): Promise<Outcome> {
  try {
    const raw: unknown = await ipcRenderer.invoke(channel, ...args);
    return isOutcome(raw) ? raw : { ok: false, message: "Inevoice gave an answer it could not read. Try again." };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

const library: ComputerLibrary = {
  platform,
  async status() {
    const raw: unknown = await ipcRenderer.invoke(IPC.libraryStatus);
    return isLibraryStatus(raw) ? raw : { snapshots: [], pdfFolder: { path: null } };
  },
  onStatus(listener: (status: LibraryStatus) => void) {
    const on = (_e: unknown, raw: unknown) => {
      if (isLibraryStatus(raw)) listener(raw);
    };
    ipcRenderer.on(IPC.libraryStatusChanged, on);
    return () => void ipcRenderer.removeListener(IPC.libraryStatusChanged, on);
  },
  takeSnapshot: () => outcomeOf(IPC.takeSnapshot),
  restoreSnapshot: (id: string) =>
    isSnapshotId(id) ? outcomeOf(IPC.restoreSnapshot, id) : Promise.resolve({ ok: false, message: "Not a snapshot" }),
  choosePdfFolder: () => outcomeOf(IPC.choosePdfFolder),
  stopPdfFolder: () => outcomeOf(IPC.stopPdfFolder),
  showFolder: (which: "snapshots" | "pdf") => ipcRenderer.send(IPC.showFolder, which),
};

const bridge: DesktopBridge = {
  platform,
  versions: { app: __APP_VERSION__, electron: process.versions.electron ?? "", chrome: process.versions.chrome ?? "" },
  connectEngine: () => ipcRenderer.send(IPC.connectEngine),
  onEngineFailed(listener) {
    const on = (_e: unknown, raw: unknown) => {
      if (isFailureMessage(raw)) listener(raw);
    };
    ipcRenderer.on(IPC.engineFailed, on);
    return () => void ipcRenderer.removeListener(IPC.engineFailed, on);
  },
  onQuit(settle) {
    ipcRenderer.on(IPC.settle, (_e, raw: unknown) => {
      if (!isSettleId(raw)) return;
      void settle()
        .catch(() => undefined)
        .finally(() => ipcRenderer.send(IPC.settled, raw));
    });
  },
  library,
  ...(__DEV_TOOLS__ ? { dev: { resetLibrary: () => ipcRenderer.invoke(IPC.resetLibrary) as Promise<void> } } : {}),
};

contextBridge.exposeInMainWorld("inevoice", bridge);
