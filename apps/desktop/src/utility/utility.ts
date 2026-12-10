import { Engine, PROTOCOL_VERSION, portTransport, serveEngine, type Transport } from "@inevoice/engine";
import { createIssueRenderer } from "@inevoice/render/issue";
import { SqliteStorage } from "@inevoice/storage/sqlite";
import type { MessagePortMain } from "electron";
import { readFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { LibraryStatus, Outcome } from "../shared/library";
import { ToUtilitySchema, type FromUtility, type Request } from "../shared/messages";
import { PdfFolder } from "./pdfFolder";
import { Snapshots } from "./snapshots";

/**
 * The utility process: the engine, its storage (SQLite, in the app's data
 * folder) and issuing's renderer — the desktop's counterpart of the web's
 * engine worker, and the only owner of the data (ARCHITECTURE invariant 23).
 * Every window is served over its own port (`connect`), with the engine
 * protocol validated at both ends as on the web; nothing reaches it through
 * main but its control messages (start, connect, stop, requests), checked
 * too.
 *
 * It also keeps the library's snapshots (a copy a day, and on request) and
 * restores one, and copies each issued PDF into the folder the user chose
 * (PLAN DT2). What it tells main about them is status only — never a record.
 */

const parent = process.parentPort;
const name = `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const log = (message: string) => console.log(message);
const send = (m: FromUtility) => parent.postMessage(m);

/** How often a daily snapshot is looked for while the app runs; the first look waits for the start to be over. */
const SNAPSHOT_CHECK_MS = 60 * 60 * 1000;
const FIRST_SNAPSHOT_CHECK_MS = 15_000;

/** The files this bundle shipped with (Typst's WASM, the fonts), by the URL the bundle gave them: `/assets/<file>`. */
const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "assets");
function appFile(url: string): Promise<Uint8Array> {
  const file = normalize(join(ASSETS, decodeURIComponent(new URL(url, "inevoice://app/").pathname.replace(/^\/assets\//, ""))));
  if (!file.startsWith(ASSETS + sep)) return Promise.reject(new Error(`Not one of the app's files: ${url}`));
  return readFile(file);
}

let library = "";
let appVersion = "";
let languages: readonly string[] = [];
let engine: Engine | undefined;
let storage: SqliteStorage | undefined;
let unsubscribe: (() => void) | undefined;
let failure: string | undefined;
let snapshots: Snapshots | undefined;
let snapshotProblem: string | undefined;
let restored: LibraryStatus["restored"];
let restoreProblem: string | undefined;
/** Windows' ports, served once the engine is open (or has failed to). */
const waiting: MessagePortMain[] = [];
const served = new Set<() => void>();
/** Snapshots and restores, one at a time. */
let work: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = work.then(task);
  work = run.catch(() => undefined);
  return run;
}

const pdfFolder = new PdfFolder({ storage: () => storage, onState: () => publish(), log });

function publish(): void {
  if (!snapshots) return;
  let list: LibraryStatus["snapshots"] = [];
  try {
    list = snapshots.list();
  } catch (err) {
    snapshotProblem = `The snapshots folder cannot be read: ${err instanceof Error ? err.message : String(err)}`;
  }
  const status: LibraryStatus = {
    snapshots: list,
    ...(snapshotProblem !== undefined ? { snapshotProblem } : {}),
    pdfFolder: pdfFolder.current,
    ...(restored ? { restored } : {}),
    ...(restoreProblem !== undefined ? { restoreProblem } : {}),
  };
  send({ type: "status", status });
}

function serve(port: MessagePortMain): void {
  const transport: Transport = portTransport(
    {
      post: (m) => port.postMessage(m),
      listen: (handler) => {
        const on = (e: { data: unknown }) => handler(e.data);
        port.on("message", on);
        return () => void port.off("message", on);
      },
      close: () => port.close(),
    },
    { onInvalid: (_m, reason) => log(`[engine] dropped a message it could not read: ${reason}`) },
  );
  port.start();
  if (failure !== undefined || !engine) {
    // The window shows why (the web does the same from its engine worker).
    transport.post({ v: PROTOCOL_VERSION, type: "notice", engine: name, level: "error", message: `Inevoice could not open your data: ${failure}` });
    return;
  }
  const stop = serveEngine(engine, transport, name, (_m, reason) => log(`[engine] dropped an invalid message: ${reason}`));
  served.add(stop);
  // The window went (closed, reloaded): its port closes with it.
  port.once("close", () => {
    stop();
    served.delete(stop);
  });
}

/** Opens the library and its engine; on failure, `failure` says why. Serves the windows waiting either way. */
async function open(): Promise<void> {
  const t = performance.now();
  failure = undefined;
  try {
    storage = new SqliteStorage(library);
    engine = await Engine.open({
      storage,
      appVersion,
      issueRenderer: createIssueRenderer({ languages: () => languages, fetchBytes: appFile, wasm: "bytes" }),
    });
    // Each document just issued is copied to the issued-PDF folder.
    unsubscribe = storage.subscribe((commit) => {
      const ids = commit.changes.filter((c) => c.table === "issuedRecords" && c.op === "put").map((c) => c.id);
      if (ids.length > 0) void pdfFolder.sync(ids);
    });
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
    log(`could not open ${library}: ${failure}`);
    await storage?.close();
    storage = undefined;
    engine = undefined;
    send({ type: "failed", message: failure });
  }
  if (engine) {
    log(`library opened in ${Math.round(performance.now() - t)} ms`);
    send({ type: "ready", engine: name });
    void pdfFolder.sync();
  }
  for (const port of waiting.splice(0)) serve(port);
}

/** Stops serving, lets every write land, closes the engine and the file. */
async function close(): Promise<void> {
  for (const s of served) s();
  served.clear();
  unsubscribe?.();
  unsubscribe = undefined;
  const e = engine;
  const s = storage;
  engine = undefined;
  storage = undefined;
  if (e) {
    // Every write the engine has made lands before the library closes.
    await e.idle();
    e.close();
  }
  await s?.close();
}

async function takeSnapshot(kind: "daily" | "manual"): Promise<void> {
  if (!snapshots) return;
  try {
    // Nothing to copy: the library could not be opened (its snapshots are what may help).
    if (!storage) throw new Error("The snapshot could not be made: the library is not open");
    const t = performance.now();
    const made = await snapshots.take(kind);
    snapshotProblem = undefined;
    log(`snapshot ${made.id} (${made.bytes} bytes) in ${Math.round(performance.now() - t)} ms`);
  } catch (err) {
    snapshotProblem = err instanceof Error ? err.message : String(err);
    log(snapshotProblem);
    throw err;
  } finally {
    publish();
  }
}

function snapshotIfDue(): void {
  void serial(async () => {
    if (snapshots?.due() && storage) await takeSnapshot("daily");
  }).catch(() => undefined);
}

/**
 * Puts snapshot `id` in the library's place: the engine closed (every
 * write landed), the library kept as a snapshot, the snapshot opened, and
 * the documents issued since carried into it. Main reloads the windows.
 */
async function restore(id: string): Promise<void> {
  if (!snapshots) throw new Error("No snapshots here");
  const snapshot = snapshots.list().find((s) => s.id === id);
  if (!snapshot) throw new Error("That snapshot is no longer there");
  const at = new Date().toISOString();
  // Checked before anything is closed: a snapshot that cannot be read changes nothing.
  snapshots.check(id);
  await close();
  // Windows that connect meanwhile wait for the library restored, not for the old failure.
  failure = undefined;
  let kept: string | undefined;
  let unreadable = false;
  try {
    ({ kept, unreadable } = snapshots.replaceLibrary(id));
  } finally {
    // Replaced or not, a library is opened: the snapshot, or the one there was.
    await open();
  }
  log(`restored ${id}; the library it replaced is ${kept ?? "(there was none)"}${unreadable ? " (unreadable)" : ""}`);
  let carried = 0;
  const problems: string[] = [];
  if (engine && kept && !unreadable) {
    let from: SqliteStorage | undefined;
    try {
      from = new SqliteStorage(kept);
      const report = await engine.carryIssued(from);
      carried = report?.documents ?? 0;
      for (const p of report?.problems ?? []) problems.push(`${p.entry}: ${p.message}`);
    } catch (err) {
      problems.push(`The invoices issued since could not be carried over: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      await from?.close();
    }
  }
  if (kept && !unreadable) {
    // One file again, as every snapshot is (it was checked, and maybe read, as a library).
    try {
      snapshots.seal(kept);
    } catch (err) {
      log(`could not seal ${kept}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  restored = { at, takenAt: snapshot.takenAt, carried, problems };
  if (failure !== undefined) throw new Error(`The snapshot was put in place but could not be opened: ${failure}`);
}

async function answer(request: Request): Promise<Outcome> {
  try {
    switch (request.type) {
      case "takeSnapshot":
        await serial(() => takeSnapshot("manual"));
        break;
      case "restore":
        try {
          await serial(() => restore(request.snapshot));
          restoreProblem = undefined;
        } catch (err) {
          restoreProblem = `The snapshot could not be restored: ${err instanceof Error ? err.message : String(err)}`;
          throw err;
        }
        break;
      case "pdfFolder":
        await pdfFolder.setFolder(request.path);
        break;
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  } finally {
    publish();
  }
}

async function stop(): Promise<void> {
  // A snapshot or restore under way finishes first: a restore half done would leave no library.
  await work;
  await close();
  send({ type: "stopped" });
  // The file is closed (`SqliteStorage.close` resolved): leave.
  setTimeout(() => process.exit(0), 50);
}

let started = false;
parent.on("message", (e: { data: unknown; ports: MessagePortMain[] }) => {
  const parsed = ToUtilitySchema.safeParse(e.data);
  if (!parsed.success) {
    log(`dropped an invalid message from main: ${parsed.error.message}`);
    return;
  }
  const m = parsed.data;
  switch (m.type) {
    case "start":
      if (started) return;
      started = true;
      library = m.library;
      appVersion = m.appVersion;
      languages = m.languages;
      try {
        snapshots = new Snapshots({ library, folder: m.snapshots });
      } catch (err) {
        snapshotProblem = `The snapshots folder cannot be used: ${err instanceof Error ? err.message : String(err)}`;
        log(snapshotProblem);
      }
      void pdfFolder.setFolder(m.pdfFolder);
      void serial(open).then(() => {
        publish();
        setTimeout(snapshotIfDue, FIRST_SNAPSHOT_CHECK_MS).unref();
        setInterval(snapshotIfDue, SNAPSHOT_CHECK_MS).unref();
      });
      return;
    case "connect": {
      const port = e.ports[0];
      if (!port) return;
      if (engine || failure !== undefined) serve(port);
      else waiting.push(port);
      return;
    }
    case "request":
      void answer(m.request).then((outcome) => send({ type: "answer", id: m.id, outcome }));
      return;
    case "stop":
      void stop();
      return;
  }
});
