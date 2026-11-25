import type { Transport } from "./protocol";

/**
 * One end of a message port, as a transport needs it: a window's
 * `MessagePort` and Electron's `MessagePortMain` (in the utility process)
 * deliver differently, so each side wraps its own in these two functions.
 */
export interface PortEnd {
  post(message: unknown): void;
  listen(handler: (message: unknown) => void): () => void;
  close?(): void;
}

/**
 * A transport over one port to one peer (desktop: a window and the utility
 * process that hosts the engine).
 *
 * **Blobs cross as bytes.** Electron's ports do not carry a Blob: a message
 * holding one arrives as `null`, silently (probed on Electron 45.4.1). Only
 * a command (`importArchive`'s file) and a command's result (an export's
 * file) hold Blobs, so those two are the messages looked through: each
 * Blob goes as `{ "@inevoice/blob": 1, type, bytes }` and comes back a Blob.
 * Reading a Blob's bytes takes time, so a message posted after one holding
 * a Blob waits its turn: messages arrive in the order they were posted.
 */
export function portTransport(end: PortEnd, options: { onInvalid?: (message: unknown, reason: string) => void } = {}): Transport {
  let queue: Promise<void> | undefined;
  return {
    post(message) {
      if (queue === undefined && !(carriesBlobs(message) && containsBlob(message))) {
        end.post(message);
        return;
      }
      const prior = queue ?? Promise.resolve();
      const mine: Promise<void> = prior
        .then(() => (carriesBlobs(message) ? encode(message) : message))
        .then(
          (encoded) => end.post(encoded),
          (err: unknown) => options.onInvalid?.(message, `A file could not be read to send: ${err instanceof Error ? err.message : String(err)}`),
        )
        .finally(() => {
          if (queue === mine) queue = undefined;
        });
      queue = mine;
    },
    listen(handler) {
      return end.listen((raw) => {
        if (!carriesBlobs(raw)) return handler(raw);
        let decoded: unknown;
        try {
          decoded = decode(raw);
        } catch (err) {
          options.onInvalid?.(raw, err instanceof Error ? err.message : String(err));
          return;
        }
        handler(decoded);
      });
    },
    close: () => end.close?.(),
  };
}

const TAG = "@inevoice/blob";

/** The two messages that can hold a Blob. */
function carriesBlobs(message: unknown): boolean {
  const type = typeof message === "object" && message !== null ? (message as { type?: unknown }).type : undefined;
  return type === "command" || type === "result";
}

function isPlain(value: unknown): value is Record<string, unknown> | unknown[] {
  if (typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return true;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function containsBlob(value: unknown): boolean {
  if (value instanceof Blob) return true;
  if (!isPlain(value)) return false;
  return (Array.isArray(value) ? value : Object.values(value)).some(containsBlob);
}

async function encode(value: unknown): Promise<unknown> {
  if (value instanceof Blob) return { [TAG]: 1, type: value.type, bytes: new Uint8Array(await value.arrayBuffer()) };
  if (!isPlain(value) || !containsBlob(value)) return value;
  if (Array.isArray(value)) return Promise.all(value.map(encode));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = await encode(v);
  return out;
}

function decode(value: unknown): unknown {
  if (!isPlain(value)) return value;
  if (Array.isArray(value)) return value.map(decode);
  if (TAG in value) {
    const { type, bytes } = value as { type?: unknown; bytes?: unknown };
    if (typeof type !== "string" || !(bytes instanceof Uint8Array)) throw new Error("A file in the message is malformed");
    return new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = decode(v);
  return out;
}
