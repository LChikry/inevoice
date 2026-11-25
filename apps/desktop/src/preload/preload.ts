import { contextBridge, ipcRenderer } from "electron";
import { ENGINE_PORT_MESSAGE, IPC, isFailureMessage, isSettleId, type DesktopBridge } from "../shared/bridge";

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
  ...(__DEV_TOOLS__ ? { dev: { resetLibrary: () => ipcRenderer.invoke(IPC.resetLibrary) as Promise<void> } } : {}),
};

contextBridge.exposeInMainWorld("inevoice", bridge);
