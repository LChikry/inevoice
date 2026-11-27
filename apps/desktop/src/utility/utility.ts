import { Engine, PROTOCOL_VERSION, portTransport, serveEngine, type Transport } from "@inevoice/engine";
import { createIssueRenderer } from "@inevoice/render/issue";
import { SqliteStorage } from "@inevoice/storage/sqlite";
import type { MessagePortMain } from "electron";
import { readFile } from "node:fs/promises";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ToUtilitySchema, type FromUtility } from "../shared/messages";

/**
 * The utility process: the engine, its storage (SQLite, in the app's data
 * folder) and issuing's renderer — the desktop's counterpart of the web's
 * engine worker, and the only owner of the data (ARCHITECTURE invariant 23).
 * Every window is served over its own port (`connect`), with the engine
 * protocol validated at both ends as on the web; nothing reaches it through
 * main but its control messages (start, connect, stop), checked too.
 */

const parent = process.parentPort;
const name = `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const log = (message: string) => console.log(message);
const send = (m: FromUtility) => parent.postMessage(m);

/** The files this bundle shipped with (Typst's WASM, the fonts), by the URL the bundle gave them: `/assets/<file>`. */
const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "assets");
function appFile(url: string): Promise<Uint8Array> {
  const file = normalize(join(ASSETS, decodeURIComponent(new URL(url, "inevoice://app/").pathname.replace(/^\/assets\//, ""))));
  if (!file.startsWith(ASSETS + sep)) return Promise.reject(new Error(`Not one of the app's files: ${url}`));
  return readFile(file);
}

let engine: Engine | undefined;
let storage: SqliteStorage | undefined;
let failure: string | undefined;
let languages: readonly string[] = [];
/** Windows' ports, served once the engine is open. */
const waiting: MessagePortMain[] = [];
const served = new Set<() => void>();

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

async function start(library: string, appVersion: string): Promise<void> {
  const t = performance.now();
  try {
    storage = new SqliteStorage(library);
    engine = await Engine.open({
      storage,
      appVersion,
      issueRenderer: createIssueRenderer({ languages: () => languages, fetchBytes: appFile, wasm: "bytes" }),
    });
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
    log(`could not open ${library}: ${failure}`);
    send({ type: "failed", message: failure });
  }
  if (engine) {
    log(`library opened in ${Math.round(performance.now() - t)} ms`);
    send({ type: "ready", engine: name });
  }
  for (const port of waiting.splice(0)) serve(port);
}

async function stop(): Promise<void> {
  for (const s of served) s();
  served.clear();
  if (engine) {
    // Every write the engine has made lands before the library closes.
    await engine.idle();
    engine.close();
  }
  storage?.close();
  send({ type: "stopped" });
  // The file closes once its last commit has (`SqliteStorage.close`); then leave.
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
      languages = m.languages;
      void start(m.library, m.appVersion);
      return;
    case "connect": {
      const port = e.ports[0];
      if (!port) return;
      if (engine || failure !== undefined) serve(port);
      else waiting.push(port);
      return;
    }
    case "stop":
      void stop();
      return;
  }
});
