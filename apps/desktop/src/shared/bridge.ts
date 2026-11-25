/**
 * What the page, the preload and main share: the IPC channels and the API
 * the preload exposes. No schema library: the preload bundles this file,
 * and each payload is checked by hand where it arrives.
 */

/** The IPC channels between the preload and main. */
export const IPC = {
  /** window → main (send): give this window a port to the engine. */
  connectEngine: "engine:connect",
  /** main → window: a port to the engine (a first one, or a restarted engine's). */
  enginePort: "engine:port",
  /** main → window: the engine cannot be started; the payload says why. */
  engineFailed: "engine:failed",
  /** main → window: the app is quitting; answer `settled` once every command sent is answered. */
  settle: "app:settle",
  /** window → main (send): the answer to `settle`, with its id. */
  settled: "app:settled",
  /** window → main (invoke, development tools builds only): wipe the library and start the engine afresh. */
  resetLibrary: "dev:reset-library",
} as const;

/** `settle`'s payload: a non-negative integer id. */
export function isSettleId(raw: unknown): raw is number {
  return Number.isSafeInteger(raw) && (raw as number) >= 0;
}

/** `engineFailed`'s payload: what to tell the user. */
export function isFailureMessage(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length > 0 && raw.length <= 2000;
}

/** The window message that hands the page its engine port (preload → page, same window only). */
export const ENGINE_PORT_MESSAGE = "inevoice:engine-port";

/** The origin the app is served from (a privileged custom protocol: never `file://`). */
export const APP_SCHEME = "inevoice";
export const APP_HOST = "app";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/**
 * What the preload gives the page, on `window.inevoice` (contextBridge): no
 * Electron object, no `ipcRenderer` — functions that each do one thing.
 */
export interface DesktopBridge {
  readonly platform: "darwin" | "win32" | "linux";
  readonly versions: { readonly app: string; readonly electron: string; readonly chrome: string };
  /**
   * Asks main for a port to the engine. It arrives as a window message
   * `{ type: ENGINE_PORT_MESSAGE }` carrying the port; a restarted engine's
   * port arrives the same way, unasked.
   */
  connectEngine(): void;
  /** Hears that the engine cannot be started (after retries): the app shows why. */
  onEngineFailed(listener: (message: string) => void): () => void;
  /**
   * Runs `settle` when the app quits, before the engine stops: resolve it
   * once every command sent has been answered (each answer is durable).
   * Main waits at most a few seconds.
   */
  onQuit(settle: () => Promise<void>): void;
  /** Development tools builds only. */
  readonly dev?: {
    /** Wipes the library file and starts the engine afresh; resolves when it is up. */
    resetLibrary(): Promise<void>;
  };
}
