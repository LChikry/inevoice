import { MemoryStorage } from "@inevoice/storage";
import { business, client, draft, issueWrites } from "@inevoice/storage/fixtures";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PdfFolder, pdfFileName, type PdfFolderState } from "./pdfFolder";

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "inevoice-pdfs-")));
});
afterEach(() => {
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

async function library(issuedCount: number): Promise<MemoryStorage> {
  const storage = new MemoryStorage({ deviceId: "dev-a" });
  await storage.apply({ writes: [{ op: "put", table: "businesses", record: business() }] });
  await storage.apply({ writes: [{ op: "put", table: "clients", record: client() }] });
  for (let i = 1; i <= issuedCount; i++) await storage.apply({ writes: await issueWrites(draft(`doc${i}`), i) });
  await storage.apply({ writes: [{ op: "put", table: "documents", record: draft("a-draft") }] });
  return storage;
}

function folderFor(storage: MemoryStorage) {
  const states: PdfFolderState[] = [];
  const logs: string[] = [];
  const folder = new PdfFolder({ storage: () => storage, onState: (s) => states.push(s), log: (m) => logs.push(m) });
  return { folder, states, logs };
}

const pdfOf = async (storage: MemoryStorage, id: string) => {
  const record = await storage.get("issuedRecords", id);
  return new Uint8Array(await (await storage.getAsset(record!.pdf))!.bytes.arrayBuffer());
};

describe("the issued-PDF folder", () => {
  it("writes every issued document's PDF as sent, by fiscal year, when a folder is chosen", async () => {
    const storage = await library(2);
    const { folder, states } = folderFor(storage);
    await folder.setFolder(dir);
    expect(readdirSync(join(dir, "2026")).sort()).toEqual(["ACME-26-0001.pdf", "ACME-26-0002.pdf"]);
    expect(readFileSync(join(dir, "2026", "ACME-26-0001.pdf"))).toEqual(Buffer.from(await pdfOf(storage, "doc1")));
    expect(states.at(-1)).toMatchObject({ path: dir, last: expect.stringMatching(/^2026\/ACME-26-000\d\.pdf$/) });
    expect(states.at(-1)?.problem).toBeUndefined();
  });

  it("writes a document just issued, and never writes again what is there", async () => {
    const storage = await library(1);
    const { folder } = folderFor(storage);
    await folder.setFolder(dir);
    const first = join(dir, "2026", "ACME-26-0001.pdf");
    writeFileSync(first, readFileSync(first)); // same bytes, touched
    await storage.apply({ writes: await issueWrites(draft("doc2"), 2) });
    await folder.sync(["doc2"]);
    expect(readdirSync(join(dir, "2026")).sort()).toEqual(["ACME-26-0001.pdf", "ACME-26-0002.pdf"]);
    await folder.sync();
    expect(readdirSync(join(dir, "2026"))).toHaveLength(2);
  });

  it("never writes over another file of the same name", async () => {
    const storage = await library(1);
    mkdirSync(join(dir, "2026"));
    writeFileSync(join(dir, "2026", "ACME-26-0001.pdf"), "the user's own file");
    const { folder } = folderFor(storage);
    await folder.setFolder(dir);
    expect(readFileSync(join(dir, "2026", "ACME-26-0001.pdf"), "utf8")).toBe("the user's own file");
    expect(readFileSync(join(dir, "2026", "ACME-26-0001 (2).pdf"))).toEqual(Buffer.from(await pdfOf(storage, "doc1")));
    // Again: the copy is found, no third.
    await folder.sync();
    expect(readdirSync(join(dir, "2026"))).toHaveLength(2);
  });

  it("says why it could not write, with a next step, and catches up once it can", async () => {
    const storage = await library(1);
    const gone = join(dir, "unplugged");
    const { folder, states } = folderFor(storage);
    await folder.setFolder(gone);
    expect(states.at(-1)?.problem).toMatch(/is not there.*choose another folder/i);
    mkdirSync(gone);
    await storage.apply({ writes: await issueWrites(draft("doc2"), 2) });
    // Asked for the new one only, it looks at every one: the first was missed.
    await folder.sync(["doc2"]);
    expect(readdirSync(join(gone, "2026")).sort()).toEqual(["ACME-26-0001.pdf", "ACME-26-0002.pdf"]);
    expect(states.at(-1)?.problem).toBeUndefined();
  });

  it("says so when it may not write there", async () => {
    if (process.getuid?.() === 0) return; // root writes anywhere
    const storage = await library(1);
    chmodSync(dir, 0o555);
    const { folder, states } = folderFor(storage);
    await folder.setFolder(dir);
    expect(states.at(-1)?.problem).toMatch(/may not write/);
    expect(existsSync(join(dir, "2026"))).toBe(false);
  });

  it("stops when the folder is taken away", async () => {
    const storage = await library(1);
    const { folder } = folderFor(storage);
    await folder.setFolder(null);
    await folder.sync();
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("a number as a file name", () => {
  it("is never a path, and is a name every system takes", () => {
    expect(pdfFileName("ACME-26-0001")).toBe("ACME-26-0001");
    expect(pdfFileName("2026/0001")).toBe("2026-0001");
    expect(pdfFileName("../../etc/passwd")).toBe("..-..-etc-passwd");
    expect(pdfFileName('A:B*C?D"E<F>G|H\\I')).toBe("A-B-C-D-E-F-G-H-I");
    expect(pdfFileName("INV 12. ")).toBe("INV 12");
    expect(pdfFileName("CON")).toBe("_CON");
    expect(pdfFileName("..")).toBe("invoice");
    expect(pdfFileName("F\u0000\u001f")).toBe("F--");
  });
});
