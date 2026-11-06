import { z } from "zod";

/**
 * The one message protocol between views and the engine, the same over every
 * transport (a `BroadcastChannel` between tabs and the engine's worker on the
 * web, a `MessagePort` to the utility process on desktop). Versioned, and
 * validated at both ends: a message that does not parse is dropped and
 * reported, never acted on.
 *
 * Views and engines are named: `client` is one view (a tab's UI), `engine`
 * one running engine. Every message carries both where it can, because a
 * broadcast reaches every tab and each keeps only what is addressed to it.
 */
export const PROTOCOL_VERSION = 1;

const Name = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const CommandId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const ToEngineSchema = z.discriminatedUnion("type", [
  /** A view asks which engine is serving: the serving one answers `leader`. */
  z.strictObject({ v: z.literal(PROTOCOL_VERSION), type: z.literal("hello"), client: Name }),
  z.strictObject({
    v: z.literal(PROTOCOL_VERSION),
    type: z.literal("command"),
    client: Name,
    id: CommandId,
    /** Sent before, to an engine that went away without answering. */
    resent: z.boolean(),
    command: z.unknown(),
  }),
  z.strictObject({
    v: z.literal(PROTOCOL_VERSION),
    type: z.literal("subscribe"),
    client: Name,
    sub: z.int().min(0),
    query: z.unknown(),
  }),
  z.strictObject({ v: z.literal(PROTOCOL_VERSION), type: z.literal("unsubscribe"), client: Name, sub: z.int().min(0) }),
  /** A one-off read: an asset's bytes. */
  z.strictObject({
    v: z.literal(PROTOCOL_VERSION),
    type: z.literal("readAsset"),
    client: Name,
    id: CommandId,
    hash: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  /** The view is going away: forget its subscriptions and history. */
  z.strictObject({ v: z.literal(PROTOCOL_VERSION), type: z.literal("bye"), client: Name }),
]);
export type ToEngine = z.infer<typeof ToEngineSchema>;

export const FromEngineSchema = z.discriminatedUnion("type", [
  /**
   * An engine is serving — sent when it starts and in answer to `hello`.
   * A view that hears a new engine resubscribes and resends what is
   * unanswered.
   */
  z.strictObject({ v: z.literal(PROTOCOL_VERSION), type: z.literal("leader"), engine: Name }),
  z.strictObject({
    v: z.literal(PROTOCOL_VERSION),
    type: z.literal("result"),
    engine: Name,
    client: Name,
    id: CommandId,
    result: z.union([
      z.strictObject({ ok: z.literal(true), value: z.unknown().optional() }),
      z.strictObject({
        ok: z.literal(false),
        error: z.strictObject({
          code: z.string(),
          message: z.string(),
          problems: z.array(z.strictObject({ path: z.string(), message: z.string() })).optional(),
        }),
      }),
    ]),
  }),
  z.strictObject({
    v: z.literal(PROTOCOL_VERSION),
    type: z.literal("data"),
    engine: Name,
    client: Name,
    sub: z.int().min(0),
    value: z.unknown(),
  }),
  z.strictObject({
    v: z.literal(PROTOCOL_VERSION),
    type: z.literal("asset"),
    engine: Name,
    client: Name,
    id: CommandId,
    asset: z
      .strictObject({ mediaType: z.string(), originalName: z.string().optional(), bytes: z.instanceof(Uint8Array) })
      .nullable(),
  }),
  /** Something every view should show: the engine could not start, a record re-stamped. */
  z.strictObject({
    v: z.literal(PROTOCOL_VERSION),
    type: z.literal("notice"),
    engine: Name,
    level: z.enum(["info", "error"]),
    message: z.string(),
  }),
]);
export type FromEngine = z.infer<typeof FromEngineSchema>;

/**
 * Where messages go: one end of a channel. `post` sends to every other end
 * (a broadcast) or the one peer (a port); `listen` hears what the other ends
 * send, never what this end sent.
 */
export interface Transport {
  post(message: unknown): void;
  listen(handler: (message: unknown) => void): () => void;
  close(): void;
}

/** A transport over a `BroadcastChannel` (web: every tab and the engine's worker). */
export function broadcastTransport(name: string): Transport {
  const channel = new BroadcastChannel(name);
  const handlers = new Set<(message: unknown) => void>();
  channel.onmessage = (e: MessageEvent) => {
    for (const h of handlers) h(e.data);
  };
  return {
    post: (m) => channel.postMessage(m),
    listen: (h) => {
      handlers.add(h);
      return () => void handlers.delete(h);
    },
    close: () => channel.close(),
  };
}

/**
 * A hub of in-memory transports, as a `BroadcastChannel` behaves: each end's
 * message reaches every other end, asynchronously, structured-cloned. For
 * tests, and for running the engine on the same thread.
 */
export function memoryHub(): { connect(): Transport } {
  const ends = new Set<{ deliver(m: unknown): void }>();
  return {
    connect() {
      const handlers = new Set<(message: unknown) => void>();
      const end = {
        deliver: (m: unknown) => {
          for (const h of handlers) h(m);
        },
      };
      ends.add(end);
      return {
        post: (m) => {
          const copy = structuredClone(m);
          for (const other of ends) {
            if (other !== end) queueMicrotask(() => other.deliver(structuredClone(copy)));
          }
        },
        listen: (h) => {
          handlers.add(h);
          return () => void handlers.delete(h);
        },
        close: () => void ends.delete(end),
      };
    },
  };
}
