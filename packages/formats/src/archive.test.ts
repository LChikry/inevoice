import { assetHash, type Asset } from "@inevoice/core";
import { FIXTURE_BUSINESS, FIXTURE_CLIENTS, ls001, LS001_PAYMENTS } from "@inevoice/document";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ARCHIVE_FORMAT, readArchive, writeArchive, type ArchiveContents } from "./archive";
import { writeZip } from "./zip";

const META = { appVersion: "0.1.0", createdAt: "2026-11-07T10:00:00.000Z" };

async function asset(text: string, name?: string): Promise<{ asset: Asset; bytes: () => Promise<Blob> }> {
  const bytes = new TextEncoder().encode(text);
  const a: Asset = { hash: await assetHash(bytes), mediaType: "application/pdf", size: bytes.byteLength, ...(name ? { originalName: name } : {}) };
  return { asset: a, bytes: async () => new Blob([bytes]) };
}

async function library(): Promise<ArchiveContents> {
  const survey = await asset("%PDF survey", "survey.pdf");
  const sheet = await asset("%PDF timesheet");
  return {
    businesses: [FIXTURE_BUSINESS],
    clients: FIXTURE_CLIENTS,
    documents: [ls001({ annexHashes: [survey.asset.hash, sheet.asset.hash] })],
    payments: LS001_PAYMENTS,
    issuedRecords: [],
    designs: [],
    assets: [survey, sheet, survey],
  };
}

const manifest = (kind = "backup") => strToU8(JSON.stringify({ format: ARCHIVE_FORMAT, version: 1, kind, ...META }));

describe("archives", () => {
  it("give back every record and file they were written with, each file once", async () => {
    const contents = await library();
    const read = await readArchive(await writeArchive("backup", contents, META));
    expect(read.problems).toEqual([]);
    expect(read.kind).toBe("backup");
    expect(read.appVersion).toBe("0.1.0");
    expect(read.records.businesses).toEqual(contents.businesses);
    expect([...read.records.clients].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [...contents.clients].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(read.records.documents).toEqual(contents.documents);
    expect(read.records.payments).toEqual(contents.payments);
    expect(read.assets.size).toBe(2);
    for (const { asset: a, bytes } of contents.assets) {
      const got = read.assets.get(a.hash)!;
      expect(got.asset).toEqual(a);
      expect(await got.bytes.text()).toBe(await (await bytes()).text());
    }
  });

  it("report each bad entry and keep the rest", async () => {
    const good = await asset("%PDF good");
    const goodBytes = new Uint8Array(await (await good.bytes()).arrayBuffer());
    const damaged = await asset("%PDF damaged");
    const orphan = await asset("%PDF orphan");
    const client = FIXTURE_CLIENTS[0]!;
    const zip = zipSync({
      "manifest.json": manifest(),
      [`clients/${client.id}.json`]: strToU8(JSON.stringify(client)),
      "clients/evil.json": strToU8(`{"id":"evil","name":"x","__proto__":{"admin":true},"addresses":[],"contacts":[],"taxIds":[],"createdAt":"2026-01-01T00:00:00.000Z","lastChange":${JSON.stringify(client.lastChange)}}`),
      "clients/bad.json": strToU8(JSON.stringify({ id: "bad" })),
      "clients/other-name.json": strToU8(JSON.stringify(client)),
      "documents/broken.json": strToU8("{ not json"),
      [`assets/${good.asset.hash}.json`]: strToU8(JSON.stringify(good.asset)),
      [`assets/${good.asset.hash}`]: goodBytes,
      [`assets/${damaged.asset.hash}.json`]: strToU8(JSON.stringify(damaged.asset)),
      [`assets/${damaged.asset.hash}`]: strToU8("%PDF something else"),
      [`assets/${orphan.asset.hash}.json`]: strToU8(JSON.stringify(orphan.asset)),
      "notes.txt": strToU8("hello"),
    });
    const read = await readArchive(new Blob([zip as BlobPart]));
    expect(read.records.clients.map((c) => c.id)).toEqual([client.id]);
    expect([...read.assets.keys()]).toEqual([good.asset.hash]);
    const why = Object.fromEntries(read.problems.map((p) => [p.entry, p.message]));
    expect(why["clients/evil.json"]).toMatch(/__proto__/);
    expect(why["clients/bad.json"]).toMatch(/Not a valid record/);
    expect(why["clients/other-name.json"]).toMatch(/disagree/);
    expect(why["documents/broken.json"]).toMatch(/Not readable JSON/);
    expect(why[`assets/${damaged.asset.hash}`]).toMatch(/damaged/);
    expect(why[`assets/${orphan.asset.hash}.json`]).toMatch(/missing/);
    expect(why["notes.txt"]).toMatch(/left out/);
  });

  it("refuse a file that is not one of ours, and one from a newer format", async () => {
    await expect(readArchive(new Blob([zipSync({ "a.json": strToU8("{}") }) as BlobPart]))).rejects.toThrow(/not an Inevoice/);
    await expect(readArchive(new Blob(["just text"]))).rejects.toThrow();
    const newer = zipSync({ "manifest.json": strToU8(JSON.stringify({ format: ARCHIVE_FORMAT, version: 99, kind: "backup", ...META })) });
    await expect(readArchive(new Blob([newer as BlobPart]))).rejects.toThrow(/newer Inevoice/);
  });

  it("carry a 200 MB backup out and back in with flat memory", async () => {
    // 200 MB of file, made a chunk at a time: the Blob's bytes live outside the JS heap.
    const chunk = new Uint8Array(4 * 1024 * 1024);
    for (let i = 0; i < chunk.length; i += 997) chunk[i] = i & 0xff;
    const parts = Array.from({ length: 50 }, () => chunk);
    const big = new Blob(parts);
    // Its name, streamed (the fixture itself must not hold 200 MB either).
    const { blobHash } = await import("@inevoice/core");
    const { hash } = await blobHash(big);
    const contents = await library();
    contents.assets.push({ asset: { hash, mediaType: "application/pdf", size: big.size }, bytes: async () => big });

    // What the process holds in JavaScript: the heap and the ArrayBuffers —
    // the slices being read, and in Node the Blobs' bytes too. The archive
    // holds the file by reference and the file read back is a slice of the
    // archive, so a round trip should hold no copy of it at all.
    const held = () => {
      const m = process.memoryUsage();
      return m.heapUsed + m.arrayBuffers;
    };
    const before = held();
    let peak = before;
    const watch = setInterval(() => (peak = Math.max(peak, held())), 2);
    const archive = await writeArchive("backup", contents, META);
    const read = await readArchive(archive);
    clearInterval(watch);
    peak = Math.max(peak, held());

    expect(read.problems).toEqual([]);
    expect(read.assets.get(hash)?.bytes.size).toBe(big.size);
    expect(archive.size).toBeGreaterThan(big.size);
    const grewMB = (peak - before) / 1048576;
    console.log(`200 MB backup round trip: heap + ArrayBuffers grew at most ${grewMB.toFixed(1)} MB`);
    expect(grewMB).toBeLessThan(64);
  }, 120_000);

  it("carry files whose bytes hold zip signatures (a PDF's or a font's may, by chance)", async () => {
    const contents = await library();
    const nasty = new Uint8Array(300);
    nasty.set([0x50, 0x4b, 0x03, 0x04], 40); // a local header's signature
    nasty.set([0x50, 0x4b, 0x07, 0x08], 120); // a data descriptor's
    nasty.set([0x50, 0x4b, 0x01, 0x02], 200); // a central directory entry's
    nasty.set([0x50, 0x4b, 0x05, 0x06], 260); // the end record's
    const hash = await assetHash(nasty);
    contents.assets.push({ asset: { hash, mediaType: "application/pdf", size: 300 }, bytes: async () => new Blob([nasty]) });
    const read = await readArchive(await writeArchive("backup", contents, META));
    expect(read.problems).toEqual([]);
    expect(new Uint8Array(await read.assets.get(hash)!.bytes.arrayBuffer())).toEqual(nasty);
  });

  it("give every record of an archive cut short, and say it was", async () => {
    const contents = await library();
    const whole = await writeArchive("backup", contents, META);
    const read = await readArchive(whole.slice(0, Math.floor(whole.size * 0.9)));
    expect(read.records.documents).toEqual(contents.documents);
    expect(read.records.businesses).toHaveLength(1);
    expect(read.problems.map((p) => p.message).join(" ")).toMatch(/cut short/);
  });

  it("refuse, entry by entry, a JSON entry too large to be a record and a name given twice", async () => {
    const huge = new Uint8Array(17 * 1024 * 1024).fill(0x20);
    const client = FIXTURE_CLIENTS[0]!;
    const read = await readArchive(
      await writeZip([
        { name: "manifest.json", data: manifest() },
        { name: "documents/huge.json", data: huge },
        { name: `clients/${client.id}.json`, data: strToU8(JSON.stringify(client)) },
        { name: `clients/${client.id}.json`, data: strToU8(JSON.stringify({ ...client, name: "Changed" })) },
      ]),
    );
    expect(read.records.clients.map((c) => c.name)).toEqual([client.name]);
    expect(read.problems).toEqual([
      { entry: "documents/huge.json", message: expect.stringMatching(/too large/) },
      { entry: `clients/${client.id}.json`, message: expect.stringMatching(/twice/) },
    ]);
  });
});
