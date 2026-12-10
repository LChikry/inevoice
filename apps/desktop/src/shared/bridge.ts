/**
 * What the page, the preload and main share: the IPC channels and the API
 * the preload exposes. No schema library: the preload bundles this file,
 * and each payload is checked by hand where it arrives.
 */
import type { ComputerLibrary, LibraryStatus, Outcome } from "./library";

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
  /** window → main (invoke): the snapshots and the issued-PDF folder (`LibraryStatus`). */
  libraryStatus: "library:status",
  /** main → window: the status changed. */
  libraryStatusChanged: "library:status-changed",
  /** window → main (invoke): take a snapshot now. */
  takeSnapshot: "library:take-snapshot",
  /** window → main (invoke, a snapshot id): put that snapshot in the library's place; every window reloads. */
  restoreSnapshot: "library:restore-snapshot",
  /** window → main (invoke): the system's folder chooser, for the issued-PDF folder. */
  choosePdfFolder: "library:choose-pdf-folder",
  /** window → main (invoke): stop copying issued PDFs. */
  stopPdfFolder: "library:stop-pdf-folder",
  /** window → main (send, "snapshots" or "pdf"): open that folder in the file manager. */
  showFolder: "library:show-folder",
} as const;

/** A snapshot's id: its file name in the snapshots folder (never a path). */
export function isSnapshotId(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length <= 80 && /^(daily|manual|before-restore)-[0-9T-]+Z\.sqlite$/.test(raw);
}

/** `showFolder`'s payload. */
export function isFolderName(raw: unknown): raw is "snapshots" | "pdf" {
  return raw === "snapshots" || raw === "pdf";
}

/** An answer main gives the page. */
export function isOutcome(raw: unknown): raw is Outcome {
  const o = raw as { ok?: unknown; message?: unknown } | null;
  return typeof o === "object" && o !== null && (o.ok === true || (o.ok === false && typeof o.message === "string"));
}

/** The status main relays (it was validated by schema where it came from, the utility process; checked again here in shape). */
export function isLibraryStatus(raw: unknown): raw is LibraryStatus {
  const s = raw as Partial<LibraryStatus> | null;
  return (
    typeof s === "object" &&
    s !== null &&
    Array.isArray(s.snapshots) &&
    s.snapshots.every((x) => isSnapshotId(x?.id) && typeof x.takenAt === "string" && typeof x.bytes === "number") &&
    typeof s.pdfFolder === "object" &&
    s.pdfFolder !== null &&
    (s.pdfFolder.path === null || typeof s.pdfFolder.path === "string")
  );
}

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
  /** The library's snapshots and the issued-PDF folder (PLAN DT2). */
  readonly library: ComputerLibrary;
  /** Development tools builds only. */
  readonly dev?: {
    /** Wipes the library file and starts the engine afresh; resolves when it is up. */
    resetLibrary(): Promise<void>;
  };
}
