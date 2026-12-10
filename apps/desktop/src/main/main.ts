import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from "electron";
import { createWriteStream, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APP_ORIGIN, APP_SCHEME, IPC, isFolderName, isSettleId, isSnapshotId } from "../shared/bridge";
import type { Outcome } from "../shared/library";
import { EngineHost } from "./engineHost";
import { appMenu } from "./menu";
import { contentType, policyFor, resolveAppFile } from "./protocol";
import { isAppUrl, lockContents, lockSession, windowPreferences } from "./security";
import { Settings } from "./settings";

/**
 * The main process: windows, menus, the app protocol and the utility
 * process's life — nothing else. It never holds a record nor relays a
 * command: a window's engine traffic goes over a port straight to the
 * utility process (`EngineHost`). Updates (DT5) and native dialogs (DT3)
 * join it here. Of the library's snapshots and the issued-PDF folder
 * (DT2) it relays status and requests, chooses the folder (a native
 * dialog) and keeps that choice (`settings.json`); the work is the utility
 * process's.
 */

const t0 = performance.now();
const here = fileURLToPath(new URL(".", import.meta.url));
const RENDERER = join(here, "../renderer");
const PRELOAD = join(here, "../preload/preload.cjs");
const UTILITY = join(here, "../utility/utility.js");

// The app's id (PLAN decision 12): the data folder and, later, signing and updates hang off it.
app.setAppUserModelId("com.inevoice.app");
// Every renderer sandboxed, whatever a window asks for.
app.enableSandbox();

// Before `ready`: the scheme is standard (relative URLs, an origin), secure
// (a secure context, as https), may be fetched, and gets V8's code cache.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

// One app per user: two would each hold the library in memory and write over each other.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void run();
}

let logStream: ReturnType<typeof createWriteStream> | undefined;
function log(message: string): void {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  logStream?.write(`${line}\n`);
}

async function run(): Promise<void> {
  await app.whenReady();
  logStream = createWriteStream(join(app.getPath("logs"), "inevoice.log"), { flags: "a" });
  log(`Inevoice ${app.getVersion()} (Electron ${process.versions.electron}) ready in ${Math.round(performance.now() - t0)} ms`);

  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppFile(RENDERER, request.url);
    if (!file) {
      log(`not found: ${request.url}`);
      return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
    }
    const body = await net.fetch(pathToFileURL(file).toString());
    return new Response(body.body, {
      status: 200,
      headers: {
        "content-type": contentType(file),
        "content-security-policy": policyFor(file),
        "x-content-type-options": "nosniff",
        "cross-origin-opener-policy": "same-origin",
      },
    });
  });

  lockSession(session.defaultSession, log);
  app.on("web-contents-created", (_e, contents) => lockContents(contents, log));

  const library = join(app.getPath("userData"), "library.sqlite");
  const snapshotsFolder = join(app.getPath("userData"), "Snapshots");
  const settings = new Settings(join(app.getPath("userData"), "settings.json"), log);
  const engine = new EngineHost({
    entry: UTILITY,
    library,
    snapshots: snapshotsFolder,
    pdfFolder: () => settings.current.pdfFolder,
    appVersion: app.getVersion(),
    languages: () => app.getPreferredSystemLanguages(),
    log,
  });
  engine.start();

  // Only the app's own top frame may speak to main.
  const fromApp = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => {
    const frame = event.senderFrame;
    // The top frame (no parent: the app has no frames, but a defect or a page could add one).
    const ok = frame !== null && frame.parent === null && isAppUrl(frame.url);
    if (!ok) log(`refused IPC from ${frame?.url ?? "a frame that is gone"}`);
    return ok;
  };
  ipcMain.on(IPC.connectEngine, (event) => {
    if (fromApp(event)) engine.connect(event.sender);
  });

  // ---- the library's snapshots and the issued-PDF folder (DT2) ----
  const refused: Outcome = { ok: false, message: "Refused" };
  engine.onStatus((status) => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.webContents.isDestroyed()) win.webContents.send(IPC.libraryStatusChanged, status);
  });
  ipcMain.handle(IPC.libraryStatus, (event) => (fromApp(event) ? (engine.status ?? { snapshots: [], pdfFolder: { path: settings.current.pdfFolder } }) : undefined));
  ipcMain.handle(IPC.takeSnapshot, (event) => (fromApp(event) ? engine.request({ type: "takeSnapshot" }) : refused));
  ipcMain.handle(IPC.restoreSnapshot, async (event, raw: unknown): Promise<Outcome> => {
    if (!fromApp(event) || !isSnapshotId(raw)) return refused;
    log(`restoring the snapshot ${raw}`);
    // Every window's commands answered (so written) before the library is replaced.
    await settleWindows();
    const outcome = await engine.request({ type: "restore", snapshot: raw });
    log(outcome.ok ? `restored ${raw}` : `could not restore ${raw}: ${outcome.message}`);
    // The library changed under every window: each starts again on it.
    for (const win of BrowserWindow.getAllWindows()) if (!win.webContents.isDestroyed()) win.webContents.reload();
    return outcome;
  });
  ipcMain.handle(IPC.choosePdfFolder, async (event): Promise<Outcome> => {
    if (!fromApp(event)) return refused;
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "Folder for issued PDFs",
      buttonLabel: "Choose",
      message: "Inevoice saves a copy of each issued invoice's PDF here, in a folder per year.",
      properties: ["openDirectory", "createDirectory"] as Array<"openDirectory" | "createDirectory">,
      ...(settings.current.pdfFolder ? { defaultPath: settings.current.pdfFolder } : {}),
    };
    const chosen = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const path = chosen.filePaths[0];
    if (chosen.canceled || !path) return { ok: true };
    try {
      settings.set({ pdfFolder: path });
    } catch (err) {
      return { ok: false, message: `The choice could not be kept: ${err instanceof Error ? err.message : String(err)}` };
    }
    log(`issued PDFs go to ${path}`);
    return engine.request({ type: "pdfFolder", path });
  });
  ipcMain.handle(IPC.stopPdfFolder, async (event): Promise<Outcome> => {
    if (!fromApp(event)) return refused;
    try {
      settings.set({ pdfFolder: null });
    } catch (err) {
      return { ok: false, message: `The choice could not be kept: ${err instanceof Error ? err.message : String(err)}` };
    }
    log("issued PDFs are no longer copied");
    return engine.request({ type: "pdfFolder", path: null });
  });
  ipcMain.on(IPC.showFolder, (event, raw: unknown) => {
    if (!fromApp(event) || !isFolderName(raw)) return;
    // Only main's own paths: the page names which folder, never where. Shown
    // in the file manager, never opened: `openPath` would launch an app
    // bundle (a folder on macOS) that an edited settings.json named.
    const status = engine.status;
    if (raw === "snapshots") {
      const newest = status?.snapshots[0];
      shell.showItemInFolder(newest ? join(snapshotsFolder, newest.id) : snapshotsFolder);
    } else {
      const folder = settings.current.pdfFolder;
      const last = status?.pdfFolder.path === folder ? status?.pdfFolder.last : undefined;
      if (folder) shell.showItemInFolder(last ? join(folder, last) : folder);
    }
  });
  if (__DEV_TOOLS__) {
    ipcMain.handle(IPC.resetLibrary, async (event) => {
      if (!fromApp(event)) throw new Error("Refused");
      await engine.stop();
      for (const suffix of ["", "-wal", "-shm"]) rmSync(library + suffix, { force: true });
      log("development: the library was wiped");
      engine.allowRestart();
      engine.start();
    });
  }

  Menu.setApplicationMenu(appMenu({ devTools: __DEV_TOOLS__, seed: () => void (BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.webContents.executeJavaScript("globalThis.__seedFixture?.()") }));

  const open = () => createWindow();
  open();
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    } else open();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) open();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  // Quitting waits for every window's commands to be answered, then for the
  // engine to write them and close the library: nothing typed is lost.
  let quitting = false;
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    void settleWindows()
      .then(() => engine.stop())
      .catch((err: unknown) => log(`quitting: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => app.quit());
  });
}

let settleSeq = 0;
/** Asks every window to finish its commands; at most 3 s. */
function settleWindows(): Promise<void> {
  const all = BrowserWindow.getAllWindows().map((w) => w.webContents);
  return Promise.all(all.map((wc) => settle(wc))).then(() => undefined);
}
function settle(wc: WebContents): Promise<void> {
  if (wc.isDestroyed()) return Promise.resolve();
  const id = ++settleSeq;
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, 3000);
    function done() {
      clearTimeout(timer);
      ipcMain.removeListener(IPC.settled, onSettled);
      resolve();
    }
    function onSettled(event: IpcMainEvent, raw: unknown) {
      if (event.sender === wc && isSettleId(raw) && raw === id) done();
    }
    ipcMain.on(IPC.settled, onSettled);
    wc.send(IPC.settle, id);
  });
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "Inevoice",
    // The shell's background, so no white flashes before the first paint.
    backgroundColor: "#f3f3f0",
    webPreferences: windowPreferences(PRELOAD),
  });
  win.once("ready-to-show", () => {
    win.show();
    log(`window shown ${Math.round(performance.now() - t0)} ms after main started`);
  });
  const wc = win.webContents;
  wc.on("console-message", (event) => {
    const { level, message, sourceId, lineNumber } = event as unknown as { level: string; message: string; sourceId: string; lineNumber: number };
    log(`[renderer ${level}] ${message}${level === "error" || level === "warning" ? ` (${sourceId}:${lineNumber})` : ""}`);
  });
  let lastGone = 0;
  wc.on("render-process-gone", (_e, details) => {
    log(`the window's renderer is gone: ${details.reason} (${details.exitCode})`);
    // Reloaded once: the data is the engine's, so a reload shows it all again.
    if (details.reason !== "clean-exit" && Date.now() - lastGone > 10_000 && !win.isDestroyed()) {
      lastGone = Date.now();
      wc.reload();
    }
  });
  wc.on("unresponsive", () => log("the window is not responding"));
  void win.loadURL(`${APP_ORIGIN}/index.html`);
  return win;
}
