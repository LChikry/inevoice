import { MemoryStorage, type StoragePort } from "@inevoice/storage";
import { describe, expect, it } from "vitest";
import { EngineClient } from "./client";
import { Engine } from "./engine";
import { serveAsLeader, serveEngine, type Locks } from "./host";
import { FromEngineSchema, memoryHub, PROTOCOL_VERSION, ToEngineSchema } from "./protocol";
import type { Directory, DocumentView, Register } from "./queries";

const tick = () => new Promise((r) => setTimeout(r, 0));
async function until(check: () => boolean, ms = 1000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await tick();
  }
}

/** The Web Locks API, as one origin's tabs share it: exclusive, queued, abortable while waiting. */
function fakeLocks(): Locks {
  const queues = new Map<string, Array<() => void>>();
  const held = new Set<string>();
  return {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        const run = () => {
          held.add(name);
          void callback()
            .then(resolve, reject)
            .finally(() => {
              held.delete(name);
              queues.get(name)?.shift()?.();
            });
        };
        if (!held.has(name)) return run();
        const queue = queues.get(name) ?? [];
        queues.set(name, queue);
        queue.push(run);
        options.signal?.addEventListener("abort", () => {
          const i = queue.indexOf(run);
          if (i >= 0) queue.splice(i, 1);
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    },
  };
}

const open = (storage: StoragePort) => () => Engine.open({ storage, appVersion: "0.1.0" });

describe("the protocol", () => {
  it("refuses messages that do not parse, at both ends", () => {
    expect(ToEngineSchema.safeParse({ v: PROTOCOL_VERSION, type: "command", client: "a b", id: "1", resent: false }).success).toBe(false);
    expect(ToEngineSchema.safeParse({ v: 2, type: "hello", client: "a" }).success).toBe(false);
    expect(FromEngineSchema.safeParse({ v: PROTOCOL_VERSION, type: "data", engine: "e", client: "c", sub: -1, value: 1 }).success).toBe(false);
  });

  it("carries commands and subscriptions between a view and the engine", async () => {
    const hub = memoryHub();
    const storage = new MemoryStorage();
    const engine = await open(storage)();
    const invalid: unknown[] = [];
    serveEngine(engine, hub.connect(), "e1", (m) => invalid.push(m));
    const view = new EngineClient(hub.connect(), { onInvalid: (m) => invalid.push(m) });
    let directory: Directory | undefined;
    let register: Register | undefined;
    view.subscribe({ type: "directory" }, (v) => (directory = v));
    view.subscribe({ type: "register" }, (v) => (register = v));
    await until(() => directory !== undefined && register !== undefined);

    const biz = await view.execute({ type: "createBusiness", legalName: "Atelier Nord" });
    expect(biz.ok).toBe(true);
    await until(() => directory!.businesses.length === 1);
    const draft = await view.execute({ type: "createDraft", businessId: biz.ok ? (biz.value as string) : "" });
    await until(() => register!.documents.length === 1);
    expect(register!.documents[0]!.id).toBe(draft.ok && draft.value);

    // A bad command comes back as an error, not silence.
    const bad = await view.execute({ type: "editDocument", id: "nope", edit: { op: "addLine" } });
    expect(bad).toMatchObject({ ok: false, error: { code: "notFound" } });
    expect(invalid).toEqual([]);
  });

  it("serves one engine per origin, and hands over when it goes, with no lost write", async () => {
    const hub = memoryHub();
    const storage = new MemoryStorage();
    const locks = fakeLocks();
    // Two tabs, each with its engine worker waiting for the lock.
    const tabA = new AbortController();
    const tabB = new AbortController();
    void serveAsLeader({ locks, lockName: "engine", transport: hub.connect(), name: "engineA", start: open(storage), signal: tabA.signal });
    void serveAsLeader({ locks, lockName: "engine", transport: hub.connect(), name: "engineB", start: open(storage), signal: tabB.signal });

    const viewA = new EngineClient(hub.connect());
    const viewB = new EngineClient(hub.connect());
    await until(() => viewA.connected && viewB.connected);

    const biz = await viewA.execute({ type: "createBusiness", legalName: "Atelier Nord" });
    const draft = await viewA.execute({ type: "createDraft", businessId: biz.ok ? (biz.value as string) : "" });
    const id = draft.ok ? (draft.value as string) : "";

    // B sees A's edits as they happen.
    let seenByB: DocumentView | null = null;
    viewB.subscribe({ type: "document", id }, (v) => (seenByB = v));
    await viewA.execute({ type: "editDocument", id, edit: { op: "set", path: ["notes"], value: "typed in A" } });
    await until(() => seenByB?.document.notes === "typed in A");

    // Tab A closes mid-edit: its engine goes, the lock passes to B's worker.
    const inFlight = viewB.execute({ type: "editDocument", id, edit: { op: "set", path: ["notes"], value: "typed in B" } });
    tabA.abort();
    expect((await inFlight).ok).toBe(true);
    await until(() => seenByB?.document.notes === "typed in B");
    const after = await viewB.execute({ type: "editDocument", id, edit: { op: "addLine" } });
    expect(after.ok).toBe(true);
    await until(() => seenByB?.document.lines.length === 2);
    const stored = await storage.get("documents", id);
    expect(stored?.notes).toBe("typed in B");
    expect(stored?.lines).toHaveLength(2);
    tabB.abort();
  });

  it("resends a command the engine never answered, and it is applied once", async () => {
    const hub = memoryHub();
    const storage = new MemoryStorage();
    const first = await open(storage)();
    const stopFirst = serveEngine(first, hub.connect(), "first");
    const view = new EngineClient(hub.connect());
    await until(() => view.connected);
    const biz = await view.execute({ type: "createBusiness" });
    const draft = await view.execute({ type: "createDraft", businessId: biz.ok ? (biz.value as string) : "" });
    const id = draft.ok ? (draft.value as string) : "";

    // The engine applies and writes the command, but stops serving before answering.
    const quiet = hub.connect();
    stopFirst();
    const result = view.execute({ type: "editDocument", id, edit: { op: "addLine" } });
    // Nobody is listening: deliver it to the stopped engine directly, as if it had heard it.
    await tick();
    // The view's third command: its id is the view's name and its sequence.
    await first.execute(view.name, `${view.name}-3`, { type: "editDocument", id, edit: { op: "addLine" } });
    expect((await storage.get("documents", id))!.lines).toHaveLength(2);

    // A new engine starts and announces itself; the view resends; it is not applied twice.
    const second = await open(storage)();
    serveEngine(second, quiet, "second");
    expect((await result).ok).toBe(true);
    expect((await storage.get("documents", id))!.lines).toHaveLength(2);
  });
});
