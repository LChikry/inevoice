import type { Engine } from "./engine";
import {
  FromEngineSchema,
  PROTOCOL_VERSION,
  ToEngineSchema,
  type FromEngine,
  type ToEngine,
  type Transport,
} from "./protocol";

/**
 * Serves `engine` over `transport`: answers commands, keeps each view's
 * subscriptions, announces itself. Every message in is validated; one that
 * does not parse is reported through `onInvalid` and dropped. Returns the
 * function that stops serving (and tells no one: a view notices the next
 * engine's `leader`).
 */
export function serveEngine(
  engine: Engine,
  transport: Transport,
  name: string,
  onInvalid: (message: unknown, reason: string) => void = () => {},
): () => void {
  const subs = new Map<string, () => void>();
  const key = (client: string, sub: number) => `${client}\u0000${sub}`;
  const send = (m: FromEngine) => {
    // Checked going out too: a value that cannot cross is a defect here, not the view's.
    const ok = FromEngineSchema.safeParse(m);
    if (!ok.success) {
      onInvalid(m, ok.error.message);
      return;
    }
    transport.post(m);
  };

  const handle = (raw: unknown) => {
    const parsed = ToEngineSchema.safeParse(raw);
    if (!parsed.success) {
      // Our own messages to views come back on a broadcast hub: not for us.
      if (FromEngineSchema.safeParse(raw).success) return;
      onInvalid(raw, parsed.error.message);
      return;
    }
    const m: ToEngine = parsed.data;
    switch (m.type) {
      case "hello":
        send({ v: PROTOCOL_VERSION, type: "leader", engine: name });
        return;
      case "command":
        void engine.execute(m.client, m.id, m.command, m.resent).then(
          (result) => send({ v: PROTOCOL_VERSION, type: "result", engine: name, client: m.client, id: m.id, result }),
          (err: unknown) => {
            // Not a refusal: a defect or the platform failing. The view gets a message; the stack stays here.
            console.error(`[engine] command ${m.id} failed`, err);
            send({
              v: PROTOCOL_VERSION,
              type: "result",
              engine: name,
              client: m.client,
              id: m.id,
              result: { ok: false, error: { code: "storage", message: err instanceof Error ? err.message : String(err) } },
            });
          },
        );
        return;
      case "subscribe": {
        const k = key(m.client, m.sub);
        subs.get(k)?.();
        try {
          const stop = engine.subscribe(m.client, m.query, (value) =>
            send({ v: PROTOCOL_VERSION, type: "data", engine: name, client: m.client, sub: m.sub, value }),
          );
          subs.set(k, stop);
        } catch (err) {
          onInvalid(m, err instanceof Error ? err.message : String(err));
        }
        return;
      }
      case "unsubscribe":
        subs.get(key(m.client, m.sub))?.();
        subs.delete(key(m.client, m.sub));
        return;
      case "readAsset":
        void engine.readAsset(m.hash).then((found) =>
          send({
            v: PROTOCOL_VERSION,
            type: "asset",
            engine: name,
            client: m.client,
            id: m.id,
            asset: found
              ? {
                  mediaType: found.asset.mediaType,
                  ...(found.asset.originalName ? { originalName: found.asset.originalName } : {}),
                  bytes: found.bytes,
                }
              : null,
          }),
        );
        return;
      case "bye":
        engine.forget(m.client);
        for (const [k, stop] of subs) {
          if (k.startsWith(`${m.client}\u0000`)) {
            stop();
            subs.delete(k);
          }
        }
        return;
    }
  };

  const unlisten = transport.listen(handle);
  send({ v: PROTOCOL_VERSION, type: "leader", engine: name });
  return () => {
    unlisten();
    for (const stop of subs.values()) stop();
    subs.clear();
  };
}

/** What `serveAsLeader` needs of the Web Locks API (`navigator.locks`). */
export interface Locks {
  request(name: string, options: { mode: "exclusive"; signal?: AbortSignal }, callback: () => Promise<unknown>): Promise<unknown>;
}

/**
 * One engine per origin: waits for the lock `lockName`, then starts the
 * engine and serves it until `signal` aborts or the holder goes away. Every
 * tab runs this in its own worker; only the lock's holder serves. When it
 * goes (its tab closed, its worker ended), the lock passes to the next
 * waiting worker, which opens the library from storage and announces
 * itself, and every view resubscribes and resends what was unanswered.
 */
export async function serveAsLeader(options: {
  locks: Locks;
  lockName: string;
  transport: Transport;
  name: string;
  start: () => Promise<Engine>;
  signal?: AbortSignal;
  onInvalid?: (message: unknown, reason: string) => void;
  onError?: (error: unknown) => void;
}): Promise<void> {
  const { locks, lockName, transport, name, start, signal } = options;
  await locks
    .request(lockName, { mode: "exclusive", ...(signal ? { signal } : {}) }, async () => {
      let engine: Engine;
      try {
        engine = await start();
      } catch (err) {
        options.onError?.(err);
        transport.post({
          v: PROTOCOL_VERSION,
          type: "notice",
          engine: name,
          level: "error",
          message: `Inevoice could not open your data: ${err instanceof Error ? err.message : String(err)}`,
        });
        throw err;
      }
      const stop = serveEngine(engine, transport, name, options.onInvalid);
      // Hold the lock until told to stop: the engine serves for the life of its worker.
      await new Promise<void>((resolve) => {
        if (signal?.aborted) resolve();
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      stop();
      // The next engine loads the library from storage: let every write land first.
      await engine.idle();
      engine.close();
    })
    .catch((err: unknown) => {
      if ((err as { name?: string })?.name === "AbortError") return;
      throw err;
    });
}
