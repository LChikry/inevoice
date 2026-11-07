import type { Command, CommandResult } from "./commands";
import { FromEngineSchema, PROTOCOL_VERSION, type FromEngine, type ToEngine, type Transport } from "./protocol";
import type { Query, QueryResult } from "./queries";

/**
 * A view's side of the engine: sends commands, holds subscriptions, and
 * survives the engine moving — when a new engine announces itself, every
 * subscription is sent again and every command not yet answered is resent
 * (marked `resent`, so the engine applies each at most once).
 *
 * Never holds the truth: results come from the engine's subscriptions.
 */
export class EngineClient {
  readonly name: string;
  private readonly transport: Transport;
  private seq = 0;
  private subSeq = 0;
  private engine: string | undefined;
  private readonly pending = new Map<string, { message: ToEngine; resolve: (r: CommandResult) => void }>();
  private readonly subs = new Map<number, { query: Query; listener: (value: unknown) => void }>();
  private readonly reads = new Map<string, (asset: AssetBytes | null) => void>();
  private readonly noticeListeners = new Set<(n: { level: "info" | "error"; message: string }) => void>();
  private readonly connectionListeners = new Set<(connected: boolean) => void>();
  private readonly whenSettled: Array<() => void> = [];
  private readonly unlisten: () => void;
  private readonly onInvalid: (message: unknown, reason: string) => void;

  constructor(transport: Transport, options: { name?: string; onInvalid?: (m: unknown, reason: string) => void } = {}) {
    this.transport = transport;
    this.name = options.name ?? randomName();
    this.onInvalid = options.onInvalid ?? (() => {});
    this.unlisten = transport.listen((m) => this.receive(m));
    this.post({ v: PROTOCOL_VERSION, type: "hello", client: this.name });
  }

  /** Whether an engine has announced itself to this view. */
  get connected(): boolean {
    return this.engine !== undefined;
  }

  onConnection(listener: (connected: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    return () => void this.connectionListeners.delete(listener);
  }

  onNotice(listener: (n: { level: "info" | "error"; message: string }) => void): () => void {
    this.noticeListeners.add(listener);
    return () => void this.noticeListeners.delete(listener);
  }

  /** Sends `command`; resolves with its result once the engine has made it durable. */
  execute(command: Command): Promise<CommandResult> {
    const id = `${this.name}-${++this.seq}`;
    const message: ToEngine = { v: PROTOCOL_VERSION, type: "command", client: this.name, id, resent: false, command };
    return new Promise((resolve) => {
      this.pending.set(id, { message, resolve });
      this.post(message);
    });
  }

  /** Subscribes to `query`: `listener` hears its result now and whenever it changes. */
  subscribe<Q extends Query>(query: Q, listener: (value: QueryResult<Q>) => void): () => void {
    const sub = ++this.subSeq;
    this.subs.set(sub, { query, listener: listener as (v: unknown) => void });
    this.post({ v: PROTOCOL_VERSION, type: "subscribe", client: this.name, sub, query });
    return () => {
      this.subs.delete(sub);
      this.post({ v: PROTOCOL_VERSION, type: "unsubscribe", client: this.name, sub });
    };
  }

  /** A stored asset's bytes, or `null` when there is none. */
  readAsset(hash: string): Promise<AssetBytes | null> {
    const id = `${this.name}-r${++this.seq}`;
    return new Promise((resolve) => {
      this.reads.set(id, resolve);
      this.post({ v: PROTOCOL_VERSION, type: "readAsset", client: this.name, id, hash });
    });
  }

  /**
   * Resolves once every command sent so far has been answered — each answer
   * means its change is durable — so a reload (an update) loses nothing.
   */
  settled(): Promise<void> {
    if (this.pending.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.whenSettled.push(resolve));
  }

  close(): void {
    this.post({ v: PROTOCOL_VERSION, type: "bye", client: this.name });
    this.unlisten();
  }

  private post(m: ToEngine): void {
    this.transport.post(m);
  }

  private receive(raw: unknown): void {
    const parsed = FromEngineSchema.safeParse(raw);
    if (!parsed.success) {
      // Other views' messages to the engine travel the same broadcast.
      if (typeof raw === "object" && raw !== null && "client" in raw && !("engine" in raw)) return;
      this.onInvalid(raw, parsed.error.message);
      return;
    }
    const m: FromEngine = parsed.data;
    switch (m.type) {
      case "leader":
        if (m.engine !== this.engine) {
          const first = this.engine === undefined;
          this.engine = m.engine;
          for (const [sub, { query }] of this.subs) {
            this.post({ v: PROTOCOL_VERSION, type: "subscribe", client: this.name, sub, query });
          }
          // Sent again: before any engine listened they reached no one, and an
          // engine that went away may have written them without answering —
          // `resent` makes the new one look for their operations first. (The
          // same engine hearing one twice applies it once, by its id.)
          for (const p of this.pending.values()) {
            if (p.message.type === "command") p.message = { ...p.message, resent: !first };
            this.post(p.message);
          }
          for (const l of this.connectionListeners) l(true);
        }
        return;
      case "result": {
        if (m.client !== this.name) return;
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        p.resolve(m.result as CommandResult);
        if (this.pending.size === 0) for (const resolve of this.whenSettled.splice(0)) resolve();
        return;
      }
      case "data": {
        if (m.client !== this.name) return;
        this.subs.get(m.sub)?.listener(m.value);
        return;
      }
      case "asset": {
        if (m.client !== this.name) return;
        const r = this.reads.get(m.id);
        this.reads.delete(m.id);
        r?.(m.asset ? { mediaType: m.asset.mediaType, bytes: m.asset.bytes, ...(m.asset.originalName ? { originalName: m.asset.originalName } : {}) } : null);
        return;
      }
      case "notice":
        for (const l of this.noticeListeners) l({ level: m.level, message: m.message });
        return;
    }
  }
}

export interface AssetBytes {
  mediaType: string;
  originalName?: string;
  bytes: Uint8Array;
}

function randomName(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(bytes, (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}
