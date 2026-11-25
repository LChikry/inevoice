import { describe, expect, it } from "vitest";
import { portTransport, type PortEnd } from "./port";
import { PROTOCOL_VERSION } from "./protocol";

/**
 * Two ends of a port as Electron's behave between a window and the utility
 * process (probed on Electron 45.4.1): a message is structured-cloned, and a
 * Blob anywhere in it makes the whole message arrive as `null`, silently.
 */
function electronLikePort(): [PortEnd, PortEnd] {
  const handlers: [Set<(m: unknown) => void>, Set<(m: unknown) => void>] = [new Set(), new Set()];
  const hasBlob = (v: unknown): boolean =>
    v instanceof Blob || (typeof v === "object" && v !== null && !(v instanceof Uint8Array) && Object.values(v).some(hasBlob));
  const end = (me: 0 | 1): PortEnd => ({
    post: (m) => {
      const copy = hasBlob(m) ? null : structuredClone(m);
      setTimeout(() => {
        for (const h of handlers[me === 0 ? 1 : 0]) h(copy);
      }, 0);
    },
    listen: (h) => {
      handlers[me].add(h);
      return () => void handlers[me].delete(h);
    },
  });
  return [end(0), end(1)];
}

function received(end: PortEnd): unknown[] {
  const got: unknown[] = [];
  end.listen((m) => got.push(m));
  return got;
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 1));
};

const importCommand = (file: Blob) => ({
  v: PROTOCOL_VERSION,
  type: "command" as const,
  client: "view",
  id: "c1",
  resent: false,
  command: { type: "importArchive", file },
});

describe("an engine transport over an Electron port", () => {
  it("is needed: a Blob posted straight through the port arrives as null", async () => {
    const [a, b] = electronLikePort();
    const got = received(b);
    a.post(importCommand(new Blob(["x"])));
    await until(() => got.length === 1);
    expect(got).toEqual([null]);
  });

  it("carries a command's Blob as bytes, and it arrives a Blob with its bytes and type", async () => {
    const [a, b] = electronLikePort();
    const sender = portTransport(a);
    const got: unknown[] = [];
    portTransport(b).listen((m) => got.push(m));
    sender.post(importCommand(new Blob([new Uint8Array([1, 2, 3])], { type: "application/zip" })));
    await until(() => got.length === 1);
    const file = (got[0] as ReturnType<typeof importCommand>).command.file;
    expect(file).toBeInstanceOf(Blob);
    expect(file.type).toBe("application/zip");
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it("carries a result's Blob (an export) back the same way", async () => {
    const [a, b] = electronLikePort();
    const got: unknown[] = [];
    portTransport(a).listen((m) => got.push(m));
    portTransport(b).post({
      v: PROTOCOL_VERSION,
      type: "result",
      engine: "e",
      client: "view",
      id: "c1",
      result: { ok: true, value: new Blob(["backup"], { type: "application/zip" }) },
    });
    await until(() => got.length === 1);
    const value = (got[0] as { result: { value: Blob } }).result.value;
    expect(value).toBeInstanceOf(Blob);
    expect(await value.text()).toBe("backup");
  });

  it("keeps messages in the order they were posted, a Blob's included", async () => {
    const [a, b] = electronLikePort();
    const sender = portTransport(a);
    const got: unknown[] = [];
    portTransport(b).listen((m) => got.push(m));
    const big = new Blob([new Uint8Array(4 * 1024 * 1024)]);
    sender.post(importCommand(big));
    sender.post({ v: PROTOCOL_VERSION, type: "hello", client: "view" });
    sender.post({ v: PROTOCOL_VERSION, type: "bye", client: "view" });
    await until(() => got.length === 3);
    expect(got.map((m) => (m as { type: string }).type)).toEqual(["command", "hello", "bye"]);
  });

  it("passes bytes and plain values as they are", async () => {
    const [a, b] = electronLikePort();
    const got: unknown[] = [];
    portTransport(b).listen((m) => got.push(m));
    const message = {
      v: PROTOCOL_VERSION,
      type: "asset",
      engine: "e",
      client: "view",
      id: "r1",
      asset: { mediaType: "image/png", bytes: new Uint8Array([7]) },
    };
    portTransport(a).post(message);
    await until(() => got.length === 1);
    expect(got[0]).toEqual(message);
  });

  it("drops what it cannot read and says so, instead of acting on it", async () => {
    const [a, b] = electronLikePort();
    const invalid: unknown[] = [];
    const got: unknown[] = [];
    portTransport(b, { onInvalid: (m) => invalid.push(m) }).listen((m) => got.push(m));
    a.post({ v: PROTOCOL_VERSION, type: "command", command: { file: { "@inevoice/blob": 1, type: 5, bytes: "no" } } });
    await until(() => invalid.length === 1);
    expect(got).toEqual([]);
  });
});
