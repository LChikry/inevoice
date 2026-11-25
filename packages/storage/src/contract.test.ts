import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assetHash } from "@inevoice/core";
import {
  business,
  bytesOf,
  client,
  design,
  draft,
  issued,
  issuedRecord,
  issueWrites,
  line,
  NOW,
  operation,
  payment,
  pdfAsset,
  stamp,
  STAMP,
} from "./fixtures";
import { IndexedDbStorage } from "./indexeddb";
import { MemoryStorage } from "./memory";
import { SqliteStorage } from "./sqlite";
import {
  ChangesetRejected,
  type Changeset,
  type Problem,
  type StoragePort,
  type Write,
} from "./port";

/**
 * The contract every v3 storage adapter keeps, run against each of them.
 * Everything here goes through `StoragePort` alone, so an adapter for a new
 * backend is added to `adapters` and must pass it as is (SQLite was, in DT1).
 */

const adapters: Array<[string, () => StoragePort]> = [
  ["MemoryStorage", () => new MemoryStorage()],
  // fake-indexeddb, as every storage test: a fresh database per case.
  ["IndexedDbStorage", () => new IndexedDbStorage(`v3-${crypto.randomUUID()}`)],
  // node:sqlite, a fresh in-memory database per case.
  ["SqliteStorage", () => new SqliteStorage(":memory:")],
];

/** The problems a changeset was refused with; fails the test if it was applied. */
async function refusal(store: StoragePort, changeset: Changeset): Promise<Problem[]> {
  const outcome = await store.apply(changeset).then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(outcome).toBeInstanceOf(ChangesetRejected);
  return [...(outcome as ChangesetRejected).problems];
}

const codes = (problems: Problem[]) => problems.map((p) => p.code);

/** Whether `value` and everything in it is frozen. */
function isFrozen(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return true;
  return Object.isFrozen(value) && Object.values(value).every(isFrozen);
}

/**
 * Runs `body` with this test, and nothing else, hearing uncaught exceptions
 * — where a listener's error is rethrown — so the runner does not count them.
 */
async function catchingUncaught(body: (thrown: unknown[]) => Promise<void>): Promise<void> {
  // Node's `process`, typed here: this package has no Node types, on purpose.
  type Listener = (err: unknown) => void;
  const process = (
    globalThis as unknown as {
      process: {
        listeners(event: string): Listener[];
        removeAllListeners(event: string): void;
        on(event: string, listener: Listener): void;
        off(event: string, listener: Listener): void;
      };
    }
  ).process;
  const thrown: unknown[] = [];
  const saved = process.listeners("uncaughtException");
  process.removeAllListeners("uncaughtException");
  const hear = (err: unknown) => thrown.push(err);
  process.on("uncaughtException", hear);
  try {
    await body(thrown);
  } finally {
    process.off("uncaughtException", hear);
    for (const listener of saved) process.on("uncaughtException", listener);
  }
}

describe.each(adapters)("%s", (_name, make) => {
  let store: StoragePort;

  beforeEach(() => {
    store = make();
  });

  afterEach(() => {
    store.close();
    vi.restoreAllMocks();
  });

  const put = (...writes: Write[]) => store.apply({ writes });

  describe("apply", () => {
    it("writes records of every table in one changeset, and reads each back by id", async () => {
      const pdf = await pdfAsset(1);
      const doc = draft("doc1", {
        annexes: [{ id: "a1", assetHash: pdf.asset.hash, title: "Survey" }],
      });
      await put(
        { op: "put", table: "businesses", record: business() },
        { op: "put", table: "clients", record: client() },
        { op: "put", table: "assets", record: pdf.asset, bytes: pdf.bytes },
        { op: "put", table: "documents", record: doc },
        { op: "put", table: "payments", record: payment("p1", "doc1", 5000) },
        { op: "put", table: "operations", record: operation("o1", "doc1", { ms: 1, counter: 0 }) },
      );

      expect(await store.get("businesses", "biz1")).toEqual(business());
      expect(await store.get("clients", "c1")).toEqual(client());
      expect(await store.get("documents", "doc1")).toEqual(doc);
      expect(await store.get("payments", "p1")).toEqual(payment("p1", "doc1", 5000));
      expect(await store.get("operations", "o1")).toEqual(
        operation("o1", "doc1", { ms: 1, counter: 0 }),
      );
      expect(await store.get("assets", pdf.asset.hash)).toEqual(pdf.asset);
      expect(await store.get("documents", "nope")).toBeUndefined();
    });

    it("returns copies: changing what was written or read changes nothing stored", async () => {
      const doc = draft();
      await put({ op: "put", table: "documents", record: doc });
      doc.lines[0]!.title = "changed after the write";
      const read = (await store.get("documents", "doc1"))!;
      read.lines[0]!.title = "changed after the read";
      expect((await store.get("documents", "doc1"))!.lines[0]!.title).toBe("Site survey");
    });

    it("is all or nothing: one write refused, and none of the others is stored", async () => {
      const problems = await refusal(store, {
        writes: [
          { op: "put", table: "businesses", record: business() },
          { op: "put", table: "documents", record: draft() },
          { op: "put", table: "clients", record: client("c1", { name: " " }) },
          { op: "put", table: "payments", record: payment("p1", "doc1", 5000) },
        ],
      });
      expect(problems).toEqual([
        expect.objectContaining({ write: 2, table: "clients", id: "c1", code: "schema" }),
      ]);
      expect(await store.get("businesses", "biz1")).toBeUndefined();
      expect(await store.get("documents", "doc1")).toBeUndefined();
      expect(await store.get("payments", "p1")).toBeUndefined();
    });

    it("keeps what was stored before a refused changeset exactly as it was", async () => {
      await put({ op: "put", table: "documents", record: draft() });
      await refusal(store, {
        writes: [
          { op: "put", table: "documents", record: draft("doc1", { lines: [] }) },
          { op: "put", table: "payments", record: payment("p1", "missing", 1) },
        ],
      });
      expect((await store.get("documents", "doc1"))!.lines).toHaveLength(1);
    });

    it("names the schema's path and message for a record its schema refuses", async () => {
      const bad = draft("doc1", { lines: [line("l1", { quantity: "1.50" })] });
      const [problem] = await refusal(store, {
        writes: [{ op: "put", table: "documents", record: bad }],
      });
      expect(problem).toMatchObject({ code: "schema", table: "documents", id: "doc1", write: 0 });
      expect(problem!.code === "schema" && problem!.issues).toEqual([
        { path: "lines.0.quantity", message: expect.stringContaining("Quantity") },
      ]);
    });

    it("reports every problem it finds, in write order, the same way every time", async () => {
      const writes: Write[] = [
        { op: "put", table: "clients", record: client("c1", { name: "" }) },
        { op: "put", table: "businesses", record: business("b1", { createdAt: "yesterday" }) },
        { op: "put", table: "payments", record: payment("p1", "missing", 100) },
      ];
      const first = await refusal(store, { writes });
      expect(first.map((p) => [p.write, p.code])).toEqual([
        [0, "schema"],
        [1, "schema"],
        [2, "missingRecord"],
      ]);
      expect(await refusal(store, { writes })).toEqual(first);
    });

    it("refuses a record written twice in one changeset", async () => {
      const problems = await refusal(store, {
        writes: [
          { op: "put", table: "clients", record: client("c1") },
          { op: "put", table: "clients", record: client("c1", { name: "Other" }) },
        ],
      });
      expect(problems).toEqual([expect.objectContaining({ write: 1, code: "duplicateWrite" })]);
    });

    it("refuses a write it does not know, as an untyped caller could send", async () => {
      const problems = await refusal(store, {
        writes: [
          { op: "upsert", table: "clients", record: client() } as never,
          { op: "put", table: "invoices", record: client() } as never,
          { op: "put", table: "clients" } as never,
          null as never,
        ],
      });
      expect(codes(problems)).toEqual(["malformed", "malformed", "malformed", "malformed"]);
    });

    // Dexie follows its transaction across `await`s for at most 100
    // microtask hops after each Dexie promise, and the rules check a client,
    // a business or a payment on its own without reading anything — so a run
    // of more than a hundred of them in one changeset left the IndexedDB
    // adapter's next read outside its transaction, which then committed early
    // (PrematureCommitError). An import writes a library's payments in a row.
    it(
      "applies changesets of many records of one kind in a row, as one",
      { timeout: 30000 },
      async () => {
        const clients: Write[] = Array.from({ length: 250 }, (_, i) => ({
          op: "put",
          table: "clients",
          record: client(`c${i}`),
        }));
        expect((await store.apply({ writes: clients })).changes).toHaveLength(250);
        const documents: Write[] = Array.from({ length: 150 }, (_, i) => ({
          op: "put",
          table: "documents",
          record: draft(`doc${i}`),
        }));
        const payments: Write[] = Array.from({ length: 150 }, (_, i) => ({
          op: "put",
          table: "payments",
          record: payment(`p${i}`, `doc${i}`, 100),
        }));
        expect((await store.apply({ writes: [...documents, ...payments] })).changes).toHaveLength(
          300,
        );
        expect((await store.listClients()).length).toBe(250);
        expect((await store.listPayments("doc149")).length).toBe(1);
      },
    );

    // Found in review: the bytes of an asset were hashed before the changeset
    // took its place in line, so a later changeset with nothing to hash
    // committed first, and the older edit overwrote the newer one.
    it("commits changesets in the order apply was called, whatever they carry", async () => {
      await put({ op: "put", table: "documents", record: draft("doc1") });
      const big = new Uint8Array(200_000);
      big[0] = 7;
      const asset = {
        hash: await assetHash(big),
        mediaType: "application/pdf" as const,
        size: big.byteLength,
      };
      const titled = (title: string) => draft("doc1", { lines: [line("l1", { title })] });
      const older = store.apply({
        writes: [
          {
            op: "put",
            table: "assets",
            record: asset,
            bytes: new Blob([big.buffer as ArrayBuffer]),
          },
          { op: "put", table: "documents", record: titled("older edit") },
        ],
      });
      const newer = store.apply({
        writes: [{ op: "put", table: "documents", record: titled("newer edit") }],
      });
      const [a, b] = await Promise.all([older, newer]);
      expect([a.seq, b.seq]).toEqual([2, 3]);
      expect((await store.get("documents", "doc1"))!.lines[0]!.title).toBe("newer edit");
    });

    it("rejects a changeset whose asset bytes cannot be read, and the ones after still apply", async () => {
      class Unreadable extends Blob {
        override arrayBuffer(): Promise<ArrayBuffer> {
          return Promise.reject(new Error("the file is gone"));
        }
      }
      const pdf = await pdfAsset(70);
      const lost = store.apply({
        writes: [
          { op: "put", table: "assets", record: pdf.asset, bytes: new Unreadable([]) },
          { op: "put", table: "clients", record: client("c1") },
        ],
      });
      const next = store.apply({ writes: [{ op: "put", table: "clients", record: client("c2") }] });
      await expect(lost).rejects.toThrow("the file is gone");
      expect((await next).changes).toEqual([{ table: "clients", id: "c2", op: "put" }]);
      expect(await store.get("clients", "c1")).toBeUndefined();
      expect(await store.hasAsset(pdf.asset.hash)).toBe(false);
    });

    it("accepts an empty changeset, which changes nothing", async () => {
      expect((await put()).changes).toEqual([]);
    });
  });

  describe("issuing", () => {
    it("turns a draft into an issued document together with its issued record and PDF", async () => {
      await put({ op: "put", table: "documents", record: draft() });
      await put(...(await issueWrites(draft(), 1)));

      expect((await store.get("documents", "doc1"))!.status).toBe("issued");
      const record = (await store.get("issuedRecords", "doc1"))!;
      expect(record.document.number).toBe("ACME-26-0001");
      expect(await store.hasAsset(record.pdf)).toBe(true);
    });

    it("reads issued records back frozen, through the issued record's parser", async () => {
      await put(...(await issueWrites(draft(), 1)));
      const record = (await store.get("issuedRecords", "doc1"))!;
      expect(isFrozen(record)).toBe(true);
      expect(() => {
        (record.document as { number: string }).number = "X";
      }).toThrow();
    });

    it("refuses an issued document without its issued record, and a record without its document", async () => {
      const [pdfWrite, docWrite, recordWrite] = await issueWrites(draft(), 1);
      expect(codes(await refusal(store, { writes: [pdfWrite!, docWrite!] }))).toEqual([
        "issueIncomplete",
      ]);
      expect(codes(await refusal(store, { writes: [pdfWrite!, recordWrite!] }))).toEqual([
        "issueIncomplete",
      ]);
    });

    it("refuses an issued record written beside its document put as a draft", async () => {
      const [pdfWrite, , recordWrite] = await issueWrites(draft(), 1);
      const problems = await refusal(store, {
        writes: [pdfWrite!, { op: "put", table: "documents", record: draft() }, recordWrite!],
      });
      expect(problems).toEqual([
        expect.objectContaining({ code: "issueIncomplete", table: "issuedRecords", id: "doc1" }),
      ]);
      expect(await store.get("issuedRecords", "doc1")).toBeUndefined();
    });

    it("refuses an issued record whose document is not the one put with it", async () => {
      const [pdfWrite, , recordWrite] = await issueWrites(draft(), 1);
      const other = issued(draft("doc1", { notes: "a different document" }), 1);
      const problems = await refusal(store, {
        writes: [pdfWrite!, { op: "put", table: "documents", record: other }, recordWrite!],
      });
      expect(codes(problems)).toEqual(["issueIncomplete"]);
    });

    it("never changes an issued document: no put, no tombstone, no delete", async () => {
      await put(...(await issueWrites(draft(), 1)));
      const again = issued(draft("doc1", { notes: "edited after issue" }), 1);
      const [, , recordWrite] = await issueWrites(
        draft("doc1", { notes: "edited after issue" }),
        1,
      );
      expect(
        codes(
          await refusal(store, {
            writes: [{ op: "put", table: "documents", record: again }, recordWrite!],
          }),
        ),
      ).toContain("issued");
      expect(
        codes(
          await refusal(store, {
            writes: [{ op: "put", table: "documents", record: draft() }],
          }),
        ),
      ).toEqual(["issued"]);
      expect(
        codes(
          await refusal(store, {
            writes: [
              {
                op: "tombstone",
                table: "documents",
                id: "doc1",
                deletedAt: NOW,
                lastChange: STAMP,
              },
            ],
          }),
        ),
      ).toEqual(["issued"]);
      expect(
        codes(await refusal(store, { writes: [{ op: "delete", table: "documents", id: "doc1" }] })),
      ).toEqual(["issued"]);
      expect((await store.get("documents", "doc1"))!.status).toBe("issued");
    });

    it("never changes or deletes an issued record", async () => {
      const writes = await issueWrites(draft(), 1);
      await put(...writes);
      expect(codes(await refusal(store, { writes: [writes[2]!] }))).toContain("issued");
      expect(
        codes(
          await refusal(store, { writes: [{ op: "delete", table: "issuedRecords", id: "doc1" }] }),
        ),
      ).toEqual(["issued"]);
    });

    it("refuses a second document with a number already issued, naming the one that has it", async () => {
      await put(...(await issueWrites(draft("doc1"), 1)));
      const writes = await issueWrites(draft("doc2"), 1);
      const problems = await refusal(store, { writes });
      expect(problems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: "unique",
            key: "sequence",
            conflictsWith: "doc1",
            id: "doc2",
          }),
          expect.objectContaining({
            code: "unique",
            key: "number",
            conflictsWith: "doc1",
            id: "doc2",
          }),
        ]),
      );
    });

    it("refuses a number already issued even under another sequence or series", async () => {
      await put(...(await issueWrites(draft("doc1"), 1)));
      const [pdfWrite] = await issueWrites(draft("doc2"), 2);
      const document = issued(draft("doc2"), 2, { number: "ACME-26-0001", series: "s-b" });
      const problems = await refusal(store, {
        writes: [
          pdfWrite!,
          { op: "put", table: "documents", record: document },
          {
            op: "put",
            table: "issuedRecords",
            record: issuedRecord(document, (pdfWrite as { record: { hash: string } }).record.hash),
          },
        ],
      });
      expect(problems).toEqual([
        expect.objectContaining({ code: "unique", key: "number", conflictsWith: "doc1" }),
      ]);
    });

    it("refuses two documents issued with one number in the same changeset", async () => {
      const a = await issueWrites(draft("doc1"), 1);
      const b = await issueWrites(draft("doc2"), 1);
      const problems = await refusal(store, { writes: [...a, ...b] });
      expect(problems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "unique", id: "doc2", conflictsWith: "doc1" }),
        ]),
      );
    });

    it("lets a number be used again by another business", async () => {
      await put(...(await issueWrites(draft("doc1"), 1)));
      const writes = await issueWrites(draft("doc2", { businessId: "biz2" }), 1);
      await put(...writes);
      expect((await store.get("documents", "doc2"))!.status).toBe("issued");
    });

    it("commits only one of two issues of the same number made at once", async () => {
      // Both changesets ready, and their PDFs stored, first: with nothing to
      // hash, the two applies start in the same tick and really overlap.
      const [a, b] = await Promise.all([
        issueWrites(draft("doc1"), 1),
        issueWrites(draft("doc2"), 1),
      ]);
      await put(a[0]!, b[0]!);
      const outcomes = await Promise.allSettled([put(...a.slice(1)), put(...b.slice(1))]);
      expect(outcomes.map((o) => o.status).sort()).toEqual(["fulfilled", "rejected"]);
      const refused = outcomes.find((o) => o.status === "rejected") as PromiseRejectedResult;
      expect(refused.reason).toBeInstanceOf(ChangesetRejected);
      expect(codes([...(refused.reason as ChangesetRejected).problems])).toContain("unique");
      expect((await store.listIssued("biz1", "s-inv", 2026)).map((d) => d.sequence)).toEqual([1]);
    });

    it("lists one series' issued documents in one fiscal year, by sequence", async () => {
      await put(...(await issueWrites(draft("doc3"), 3)));
      await put(...(await issueWrites(draft("doc1"), 1)));
      await put(...(await issueWrites(draft("doc2"), 2)));
      await put({ op: "put", table: "documents", record: draft("doc4") });
      expect((await store.listIssued("biz1", "s-inv", 2026)).map((d) => d.id)).toEqual([
        "doc1",
        "doc2",
        "doc3",
      ]);
      expect(await store.listIssued("biz1", "s-inv", 2027)).toEqual([]);
      expect(await store.listIssued("biz1", "s-other", 2026)).toEqual([]);
    });
  });

  describe("assets", () => {
    it("are stored by hash: put verifies the bytes, get returns them, has says so", async () => {
      const pdf = await pdfAsset(7, 8, 9);
      expect(await store.hasAsset(pdf.asset.hash)).toBe(false);
      await store.putAsset(pdf.asset, pdf.bytes);
      expect(await store.hasAsset(pdf.asset.hash)).toBe(true);
      const got = (await store.getAsset(pdf.asset.hash))!;
      expect(got.asset).toEqual(pdf.asset);
      expect(await bytesOf(got.bytes)).toEqual(await bytesOf(pdf.bytes));
      expect(await store.getAsset("f".repeat(64))).toBeUndefined();
    });

    it("refuses bytes that do not hash to the asset's name, or are not its size", async () => {
      const pdf = await pdfAsset(1);
      const other = await pdfAsset(2);
      const wrongBytes = store.putAsset(pdf.asset, other.bytes);
      await expect(wrongBytes).rejects.toBeInstanceOf(ChangesetRejected);
      await expect(wrongBytes).rejects.toMatchObject({ problems: [{ code: "assetMismatch" }] });
      const wrongSize = store.putAsset({ ...pdf.asset, size: 99 }, pdf.bytes);
      await expect(wrongSize).rejects.toMatchObject({ problems: [{ code: "assetMismatch" }] });
      expect(await store.hasAsset(pdf.asset.hash)).toBe(false);
    });

    it("stores the same bytes once, keeping the first metadata, however often they are put", async () => {
      const pdf = await pdfAsset(3);
      await store.putAsset(pdf.asset, pdf.bytes);
      await store.putAsset({ ...pdf.asset, originalName: "again.pdf" }, pdf.bytes);
      expect((await store.get("assets", pdf.asset.hash))!.originalName).toBe("survey.pdf");
      const commit = await put({ op: "put", table: "assets", record: pdf.asset, bytes: pdf.bytes });
      expect(commit.changes).toEqual([]);
    });

    it("must exist for every annex a document lists: stored already or put with it", async () => {
      const stored = await pdfAsset(1);
      const withIt = await pdfAsset(2);
      const missing = await pdfAsset(3);
      await store.putAsset(stored.asset, stored.bytes);
      const doc = (annexHashes: string[]) =>
        draft("doc1", {
          annexes: annexHashes.map((h, i) => ({ id: `a${i}`, assetHash: h, title: "" })),
        });

      const problems = await refusal(store, {
        writes: [
          { op: "put", table: "documents", record: doc([stored.asset.hash, missing.asset.hash]) },
        ],
      });
      expect(problems).toEqual([
        expect.objectContaining({ code: "missingAsset", hash: missing.asset.hash, id: "doc1" }),
      ]);
      await put(
        { op: "put", table: "documents", record: doc([stored.asset.hash, withIt.asset.hash]) },
        { op: "put", table: "assets", record: withIt.asset, bytes: withIt.bytes },
      );
      expect((await store.get("documents", "doc1"))!.annexes).toHaveLength(2);
    });

    it("must exist for an issued record's PDF and fonts", async () => {
      const font = await pdfAsset(40);
      const [pdfWrite] = await issueWrites(draft(), 1);
      const document = issued(draft(), 1);
      const pdfHash = (pdfWrite as { record: { hash: string } }).record.hash;
      const record = issuedRecord(document, pdfHash, [font.asset.hash]);
      const problems = await refusal(store, {
        writes: [
          { op: "put", table: "documents", record: document },
          { op: "put", table: "issuedRecords", record },
        ],
      });
      expect(problems.map((p) => p.code === "missingAsset" && p.hash)).toEqual([
        pdfHash,
        font.asset.hash,
      ]);
    });

    it("may be deleted only when no record names it", async () => {
      const pdf = await pdfAsset(5);
      const unused = await pdfAsset(6);
      await store.putAsset(pdf.asset, pdf.bytes);
      await store.putAsset(unused.asset, unused.bytes);
      await put({
        op: "put",
        table: "documents",
        record: draft("doc1", { annexes: [{ id: "a1", assetHash: pdf.asset.hash, title: "" }] }),
      });

      expect(
        await refusal(store, { writes: [{ op: "delete", table: "assets", id: pdf.asset.hash }] }),
      ).toEqual([
        expect.objectContaining({ code: "assetInUse", usedBy: { table: "documents", id: "doc1" } }),
      ]);
      await put({ op: "delete", table: "assets", id: unused.asset.hash });
      expect(await store.hasAsset(unused.asset.hash)).toBe(false);

      // Removing the annex in the same changeset frees it.
      await put(
        { op: "put", table: "documents", record: draft("doc1") },
        { op: "delete", table: "assets", id: pdf.asset.hash },
      );
      expect(await store.getAsset(pdf.asset.hash)).toBeUndefined();
    });

    it("named by an issued record — its PDF, each of its fonts — are in use for good", async () => {
      const pdf = await pdfAsset(60);
      const font = await pdfAsset(61);
      const document = issued(draft(), 1);
      await put(
        { op: "put", table: "assets", record: pdf.asset, bytes: pdf.bytes },
        { op: "put", table: "assets", record: font.asset, bytes: font.bytes },
        { op: "put", table: "documents", record: document },
        {
          op: "put",
          table: "issuedRecords",
          record: issuedRecord(document, pdf.asset.hash, [font.asset.hash]),
        },
      );
      for (const hash of [pdf.asset.hash, font.asset.hash]) {
        expect(
          await refusal(store, { writes: [{ op: "delete", table: "assets", id: hash }] }),
        ).toEqual([
          expect.objectContaining({
            code: "assetInUse",
            usedBy: { table: "issuedRecords", id: "doc1" },
          }),
        ]);
        expect(await store.hasAsset(hash)).toBe(true);
      }
    });

    it("must exist for a business's logo and signature and a design's pictures, and stay while named (DS3)", async () => {
      const logo = await pdfAsset(70);
      const picture = await pdfAsset(71);
      const withPicture = (hash: string) => {
        const d = design("des1");
        d.sections[0]!.columns[0]!.blocks.push({ kind: "image", source: "picture", asset: hash, width: 80 });
        return d;
      };
      expect(
        (await refusal(store, {
          writes: [
            { op: "put", table: "businesses", record: business("biz1", { logo: logo.asset.hash }) },
            { op: "put", table: "designs", record: withPicture(picture.asset.hash) },
          ],
        })).map((p) => [p.code, p.table, p.code === "missingAsset" && p.hash]),
      ).toEqual([
        ["missingAsset", "businesses", logo.asset.hash],
        ["missingAsset", "designs", picture.asset.hash],
      ]);
      await put(
        { op: "put", table: "assets", record: logo.asset, bytes: logo.bytes },
        { op: "put", table: "assets", record: picture.asset, bytes: picture.bytes },
        { op: "put", table: "businesses", record: business("biz1", { logo: logo.asset.hash, signature: logo.asset.hash }) },
        { op: "put", table: "designs", record: withPicture(picture.asset.hash) },
      );
      for (const [hash, usedBy] of [
        [logo.asset.hash, { table: "businesses", id: "biz1" }],
        [picture.asset.hash, { table: "designs", id: "des1" }],
      ] as const) {
        expect(await refusal(store, { writes: [{ op: "delete", table: "assets", id: hash }] })).toEqual([
          expect.objectContaining({ code: "assetInUse", usedBy }),
        ]);
      }
    });

    it("named by an issued record's frozen design — its pictures — are in use for good (DS3)", async () => {
      const pdf = await pdfAsset(80);
      const picture = await pdfAsset(81);
      const document = issued(draft(), 1);
      const record = issuedRecord(document, pdf.asset.hash);
      const frozen = design("des1");
      frozen.sections[0]!.columns[0]!.blocks.push({ kind: "image", source: "picture", asset: picture.asset.hash, width: 80 });
      const withDesign = { ...record, design: { designId: document.designId, design: JSON.parse(JSON.stringify(frozen)) } };
      expect(
        (await refusal(store, {
          writes: [
            { op: "put", table: "assets", record: pdf.asset, bytes: pdf.bytes },
            { op: "put", table: "documents", record: document },
            { op: "put", table: "issuedRecords", record: withDesign },
          ],
        })).map((p) => (p.code === "missingAsset" ? p.hash : `${p.code}: ${p.message}`)),
      ).toEqual([picture.asset.hash]);
      await put(
        { op: "put", table: "assets", record: pdf.asset, bytes: pdf.bytes },
        { op: "put", table: "assets", record: picture.asset, bytes: picture.bytes },
        { op: "put", table: "documents", record: document },
        { op: "put", table: "issuedRecords", record: withDesign },
      );
      expect(await refusal(store, { writes: [{ op: "delete", table: "assets", id: picture.asset.hash }] })).toEqual([
        expect.objectContaining({ code: "assetInUse", usedBy: { table: "issuedRecords", id: "doc1" } }),
      ]);
    });

    it("named by a tombstoned draft are still in use: the draft can be restored", async () => {
      const pdf = await pdfAsset(5);
      await store.putAsset(pdf.asset, pdf.bytes);
      await put({
        op: "put",
        table: "documents",
        record: draft("doc1", { annexes: [{ id: "a1", assetHash: pdf.asset.hash, title: "" }] }),
      });
      await put({
        op: "tombstone",
        table: "documents",
        id: "doc1",
        deletedAt: NOW,
        lastChange: STAMP,
      });
      expect(
        codes(
          await refusal(store, { writes: [{ op: "delete", table: "assets", id: pdf.asset.hash }] }),
        ),
      ).toEqual(["assetInUse"]);
    });
  });

  describe("payments and the amount bound", () => {
    it("need their document, stored or put with them", async () => {
      expect(
        await refusal(store, {
          writes: [{ op: "put", table: "payments", record: payment("p1", "doc1", 100) }],
        }),
      ).toEqual([
        expect.objectContaining({
          code: "missingRecord",
          missing: { table: "documents", id: "doc1" },
        }),
      ]);
      await put(
        { op: "put", table: "payments", record: payment("p1", "doc1", 100) },
        { op: "put", table: "documents", record: draft() },
      );
      expect(await store.listPayments("doc1")).toHaveLength(1);
    });

    it("refuse a payment that takes the paid amount past the bound, counting every live payment", async () => {
      await put({ op: "put", table: "documents", record: draft() });
      await put({ op: "put", table: "payments", record: payment("p1", "doc1", 6 * 10 ** 14) });
      await put({
        op: "put",
        table: "payments",
        record: { ...payment("gone", "doc1", 9 * 10 ** 14), deletedAt: NOW },
      });
      const problems = await refusal(store, {
        writes: [{ op: "put", table: "payments", record: payment("p2", "doc1", 5 * 10 ** 14) }],
      });
      expect(problems).toEqual([
        expect.objectContaining({ code: "amountBound", path: "payments", id: "p2" }),
      ]);
      // 6 + 3: within the bound. The tombstoned payment counted for nothing.
      await put({ op: "put", table: "payments", record: payment("p2", "doc1", 3 * 10 ** 14) });
    });

    it("refuse a document change that takes the balance past the bound with the payments it has", async () => {
      // A refund of 6 × 10^14 on a draft of 100.00: the balance is 6 × 10^14 + 120.00.
      await put({ op: "put", table: "documents", record: draft() });
      await put({ op: "put", table: "payments", record: payment("p1", "doc1", -6 * 10 ** 14) });
      const bigger = draft("doc1", {
        lines: [line("l1", { unitPrice: 5 * 10 ** 14, tax: { category: "Z", rate: "0" } })],
      });
      expect(
        codes(
          await refusal(store, { writes: [{ op: "put", table: "documents", record: bigger }] }),
        ),
      ).toEqual(["amountBound"]);
    });

    it("refuse a tombstone of a payment that takes the balance past the bound", async () => {
      // Total 9 × 10^14 less a payment of 2 × 10^14 and a refund of −2 × 10^14:
      // removing the payment leaves a balance of 11 × 10^14.
      const big = draft("doc1", {
        lines: [line("l1", { unitPrice: 9 * 10 ** 14, tax: { category: "Z", rate: "0" } })],
      });
      await put(
        { op: "put", table: "documents", record: big },
        { op: "put", table: "payments", record: payment("in", "doc1", 2 * 10 ** 14) },
        { op: "put", table: "payments", record: payment("out", "doc1", -2 * 10 ** 14) },
      );
      expect(
        codes(
          await refusal(store, {
            writes: [
              { op: "tombstone", table: "payments", id: "in", deletedAt: NOW, lastChange: STAMP },
            ],
          }),
        ),
      ).toEqual(["amountBound"]);
    });

    it("refuse a payment moved off a document when that document's balance passes the bound", async () => {
      // Total 9 × 10^14 less 2 × 10^14 paid and a 2 × 10^14 refund: moving the
      // payment to another document leaves this one 11 × 10^14 due.
      const big = draft("doc1", {
        lines: [line("l1", { unitPrice: 9 * 10 ** 14, tax: { category: "Z", rate: "0" } })],
      });
      await put(
        { op: "put", table: "documents", record: big },
        { op: "put", table: "documents", record: draft("doc2") },
        { op: "put", table: "payments", record: payment("in", "doc1", 2 * 10 ** 14) },
        { op: "put", table: "payments", record: payment("out", "doc1", -2 * 10 ** 14) },
      );
      expect(
        await refusal(store, {
          writes: [{ op: "put", table: "payments", record: payment("in", "doc2", 2 * 10 ** 14) }],
        }),
      ).toEqual([
        expect.objectContaining({ code: "amountBound", message: expect.stringContaining("doc1") }),
      ]);
    });

    it("are recorded against an issued document too: they arrive after issue", async () => {
      await put(...(await issueWrites(draft(), 1)));
      await put({ op: "put", table: "payments", record: payment("p1", "doc1", 12000) });
      expect((await store.listPayments("doc1")).map((p) => p.id)).toEqual(["p1"]);
    });

    it("are listed by date, then id, without the tombstoned unless asked", async () => {
      await put(
        { op: "put", table: "documents", record: draft() },
        { op: "put", table: "payments", record: payment("b", "doc1", 1, "2026-03-01") },
        { op: "put", table: "payments", record: payment("a", "doc1", 1, "2026-03-01") },
        { op: "put", table: "payments", record: payment("c", "doc1", 1, "2026-01-15") },
        { op: "put", table: "payments", record: { ...payment("d", "doc1", 1), deletedAt: NOW } },
      );
      await put({ op: "put", table: "documents", record: draft("doc2") });
      await put({ op: "put", table: "payments", record: payment("e", "doc2", 1) });
      expect((await store.listPayments("doc1")).map((p) => p.id)).toEqual(["c", "a", "b"]);
      // Every document's, when none is named.
      expect((await store.listPayments()).map((p) => p.id)).toEqual(["c", "a", "b", "e"]);
      expect((await store.listPayments("doc1", { includeDeleted: true })).map((p) => p.id)).toEqual(
        ["c", "a", "b", "d"],
      );
    });
  });

  describe("tombstones", () => {
    it("keep a deleted business, client, draft or payment, with the deletion's stamp", async () => {
      await put(
        { op: "put", table: "businesses", record: business() },
        { op: "put", table: "clients", record: client() },
        { op: "put", table: "documents", record: draft() },
        { op: "put", table: "payments", record: payment("p1", "doc1", 100) },
      );
      const later = stamp(Date.parse(NOW) + 1000, 0, "dev-b");
      const tombstone = (
        table: "businesses" | "clients" | "documents" | "payments",
        id: string,
      ): Write => ({
        op: "tombstone",
        table,
        id,
        deletedAt: "2026-10-28T10:00:00.000Z",
        lastChange: later,
      });
      const commit = await put(
        tombstone("businesses", "biz1"),
        tombstone("clients", "c1"),
        tombstone("documents", "doc1"),
        tombstone("payments", "p1"),
      );
      expect(commit.changes.map((c) => c.op)).toEqual([
        "tombstone",
        "tombstone",
        "tombstone",
        "tombstone",
      ]);
      for (const [table, id] of [
        ["businesses", "biz1"],
        ["clients", "c1"],
        ["documents", "doc1"],
        ["payments", "p1"],
      ] as const) {
        expect(await store.get(table, id)).toMatchObject({
          deletedAt: "2026-10-28T10:00:00.000Z",
          lastChange: later,
        });
      }
    });

    it("are left out of every list unless asked for", async () => {
      await put(
        { op: "put", table: "businesses", record: business("b1") },
        { op: "put", table: "businesses", record: business("b2", { deletedAt: NOW }) },
        { op: "put", table: "clients", record: client("c1") },
        { op: "put", table: "clients", record: client("c2", { deletedAt: NOW }) },
        { op: "put", table: "documents", record: draft("d1") },
        { op: "put", table: "documents", record: draft("d2", { deletedAt: NOW }) },
      );
      expect((await store.listBusinesses()).map((b) => b.id)).toEqual(["b1"]);
      expect((await store.listBusinesses({ includeDeleted: true })).map((b) => b.id)).toEqual([
        "b1",
        "b2",
      ]);
      expect((await store.listClients()).map((c) => c.id)).toEqual(["c1"]);
      expect((await store.listClients({ includeDeleted: true })).map((c) => c.id)).toEqual([
        "c1",
        "c2",
      ]);
      expect((await store.listDocuments()).map((d) => d.id)).toEqual(["d1"]);
      expect((await store.listDocuments({ includeDeleted: true })).map((d) => d.id)).toEqual([
        "d1",
        "d2",
      ]);
    });

    it("need the record they delete", async () => {
      expect(
        await refusal(store, {
          writes: [
            { op: "tombstone", table: "clients", id: "c9", deletedAt: NOW, lastChange: STAMP },
          ],
        }),
      ).toEqual([
        expect.objectContaining({ code: "missingRecord", missing: { table: "clients", id: "c9" } }),
      ]);
    });

    it("carry a real time and a clock stamp the schema accepts", async () => {
      await put({ op: "put", table: "clients", record: client() });
      expect(
        codes(
          await refusal(store, {
            writes: [
              { op: "tombstone", table: "clients", id: "c1", deletedAt: "soon", lastChange: STAMP },
            ],
          }),
        ),
      ).toEqual(["schema"]);
    });

    it("are the only way to delete a business, client, draft or payment", async () => {
      await put(
        { op: "put", table: "businesses", record: business() },
        { op: "put", table: "clients", record: client() },
        { op: "put", table: "documents", record: draft() },
        { op: "put", table: "payments", record: payment("p1", "doc1", 100) },
      );
      const problems = await refusal(store, {
        writes: [
          { op: "delete", table: "businesses", id: "biz1" },
          { op: "delete", table: "clients", id: "c1" },
          { op: "delete", table: "documents", id: "doc1" },
          { op: "delete", table: "payments", id: "p1" },
        ],
      });
      expect(codes(problems)).toEqual([
        "tombstoneOnly",
        "tombstoneOnly",
        "tombstoneOnly",
        "tombstoneOnly",
      ]);
      expect(await store.get("clients", "c1")).toEqual(client());
    });
  });

  describe("the operation log", () => {
    it("is appended in the changeset whose records it changes", async () => {
      const commit = await put(
        { op: "put", table: "documents", record: draft() },
        { op: "put", table: "operations", record: operation("o1", "doc1", { ms: 10, counter: 0 }) },
      );
      expect(commit.changes).toEqual([
        { table: "documents", id: "doc1", op: "put" },
        { table: "operations", id: "o1", op: "put" },
      ]);
    });

    it("is append-only: an operation is never rewritten or deleted", async () => {
      await put(
        { op: "put", table: "documents", record: draft() },
        { op: "put", table: "operations", record: operation("o1", "doc1", { ms: 10, counter: 0 }) },
      );
      expect(
        codes(
          await refusal(store, {
            writes: [
              {
                op: "put",
                table: "operations",
                record: operation("o1", "doc1", { ms: 11, counter: 0 }),
              },
            ],
          }),
        ),
      ).toEqual(["appendOnly"]);
      expect(
        codes(await refusal(store, { writes: [{ op: "delete", table: "operations", id: "o1" }] })),
      ).toEqual(["appendOnly"]);
    });

    it("needs the operation's document", async () => {
      expect(
        await refusal(store, {
          writes: [
            {
              op: "put",
              table: "operations",
              record: operation("o1", "doc9", { ms: 1, counter: 0 }),
            },
          ],
        }),
      ).toEqual([
        expect.objectContaining({
          code: "missingRecord",
          missing: { table: "documents", id: "doc9" },
        }),
      ]);
    });

    it("reads a document's operations in clock order, then device, then id, within a range", async () => {
      await put(
        { op: "put", table: "documents", record: draft() },
        { op: "put", table: "documents", record: draft("doc2") },
      );
      await put(
        { op: "put", table: "operations", record: operation("e", "doc1", { ms: 30, counter: 0 }) },
        { op: "put", table: "operations", record: operation("d", "doc1", { ms: 20, counter: 1 }) },
        {
          op: "put",
          table: "operations",
          record: operation("c", "doc1", { ms: 20, counter: 0 }, "dev-b"),
        },
        {
          op: "put",
          table: "operations",
          record: operation("b", "doc1", { ms: 20, counter: 0 }, "dev-a"),
        },
        { op: "put", table: "operations", record: operation("a2", "doc1", { ms: 10, counter: 0 }) },
        { op: "put", table: "operations", record: operation("a1", "doc1", { ms: 10, counter: 0 }) },
        { op: "put", table: "operations", record: operation("x", "doc2", { ms: 15, counter: 0 }) },
      );
      const ids = async (range?: Parameters<StoragePort["listOperations"]>[1]) =>
        (await store.listOperations("doc1", range)).map((o) => o.id);
      expect(await ids()).toEqual(["a1", "a2", "b", "c", "d", "e"]);
      expect(await ids({ from: { ms: 20, counter: 0 } })).toEqual(["b", "c", "d", "e"]);
      expect(await ids({ to: { ms: 20, counter: 1 } })).toEqual(["a1", "a2", "b", "c"]);
      expect(
        await ids({ from: { ms: 20, counter: 0 }, to: { ms: 30, counter: 0 }, limit: 2 }),
      ).toEqual(["b", "c"]);
      expect(await ids({ limit: 0 })).toEqual([]);
      expect(await store.listOperations("doc3")).toEqual([]);
    });
  });

  describe("document queries", () => {
    beforeEach(async () => {
      const buyer = (clientId?: string) => ({
        name: "Buyer",
        address: { lines: [] },
        taxIds: [],
        ...(clientId ? { clientId } : {}),
      });
      await put(
        {
          op: "put",
          table: "documents",
          record: draft("d-mar", { issueDate: "2026-03-01", buyer: buyer("acme") }),
        },
        {
          op: "put",
          table: "documents",
          record: draft("d-jan", { issueDate: "2026-01-15", buyer: buyer("acme") }),
        },
        {
          op: "put",
          table: "documents",
          record: draft("d-feb", { issueDate: "2026-02-10", buyer: buyer("lodz") }),
        },
        { op: "put", table: "documents", record: draft("d-none", { issueDate: "2026-02-10" }) },
        {
          op: "put",
          table: "documents",
          record: draft("d-typed", { issueDate: "2026-02-11", buyer: buyer() }),
        },
        {
          op: "put",
          table: "documents",
          record: draft("d-gone", {
            issueDate: "2026-02-10",
            buyer: buyer("acme"),
            deletedAt: NOW,
          }),
        },
      );
      await put(
        ...(await issueWrites(
          draft("d-issued", { issueDate: "2026-02-20", buyer: buyer("acme") }),
          1,
        )),
      );
    });

    const ids = async (query?: Parameters<StoragePort["listDocuments"]>[0]) =>
      (await store.listDocuments(query)).map((d) => d.id);

    it("lists every live document by issue date, then id", async () => {
      expect(await ids()).toEqual(["d-jan", "d-feb", "d-none", "d-typed", "d-issued", "d-mar"]);
    });

    it("by client, and the Unregistered ones with none", async () => {
      expect(await ids({ clientId: "acme" })).toEqual(["d-jan", "d-issued", "d-mar"]);
      expect(await ids({ clientId: "acme", includeDeleted: true })).toEqual([
        "d-jan",
        "d-gone",
        "d-issued",
        "d-mar",
      ]);
      expect(await ids({ clientId: null })).toEqual(["d-none", "d-typed"]);
      expect(await ids({ clientId: "nobody" })).toEqual([]);
    });

    it("by status", async () => {
      expect(await ids({ status: "issued" })).toEqual(["d-issued"]);
      expect(await ids({ status: "draft" })).toEqual([
        "d-jan",
        "d-feb",
        "d-none",
        "d-typed",
        "d-mar",
      ]);
    });

    it("by issue date, both ends included, either end open", async () => {
      expect(await ids({ issueDate: { from: "2026-02-10", to: "2026-02-20" } })).toEqual([
        "d-feb",
        "d-none",
        "d-typed",
        "d-issued",
      ]);
      expect(await ids({ issueDate: { from: "2026-02-21" } })).toEqual(["d-mar"]);
      expect(await ids({ issueDate: { to: "2026-01-15" } })).toEqual(["d-jan"]);
    });

    it("with every filter given holding at once", async () => {
      expect(
        await ids({ clientId: "acme", status: "draft", issueDate: { from: "2026-02-01" } }),
      ).toEqual(["d-mar"]);
    });
  });

  describe("businesses and clients", () => {
    it("are listed in id order", async () => {
      await put(
        { op: "put", table: "clients", record: client("c2", { name: "Alpha" }) },
        { op: "put", table: "clients", record: client("c1", { name: "Zed" }) },
        { op: "put", table: "businesses", record: business("b2") },
        { op: "put", table: "businesses", record: business("b1") },
      );
      expect((await store.listClients()).map((c) => c.id)).toEqual(["c1", "c2"]);
      expect((await store.listBusinesses()).map((b) => b.id)).toEqual(["b1", "b2"]);
    });

    it("are replaced whole by a put", async () => {
      await put({ op: "put", table: "clients", record: client("c1", { website: "acme.example" }) });
      await put({ op: "put", table: "clients", record: client("c1", { name: "Acme SA" }) });
      expect(await store.get("clients", "c1")).toEqual(client("c1", { name: "Acme SA" }));
    });
  });

  describe("designs (PLAN decision 27)", () => {
    it("are stored, read back and listed in id order, without the tombstoned unless asked", async () => {
      await put(
        { op: "put", table: "designs", record: design("des2", { name: "B" }) },
        { op: "put", table: "designs", record: design("des1") },
        { op: "put", table: "designs", record: design("des3", { deletedAt: NOW }) },
      );
      expect(await store.get("designs", "des1")).toEqual(design("des1"));
      expect((await store.listDesigns()).map((d) => d.id)).toEqual(["des1", "des2"]);
      expect((await store.listDesigns({ includeDeleted: true })).map((d) => d.id)).toEqual(["des1", "des2", "des3"]);
    });

    it("are parsed by the design schema: a colour that is not #rrggbb, a starter's id, are refused", async () => {
      const bad = design();
      bad.theme = { ...bad.theme, color: { ...bad.theme.color, accent: "red" } };
      expect(codes(await refusal(store, { writes: [{ op: "put", table: "designs", record: bad }] }))).toEqual(["schema"]);
      expect(codes(await refusal(store, { writes: [{ op: "put", table: "designs", record: design("classic") }] }))).toEqual(["schema"]);
      expect(await store.listDesigns({ includeDeleted: true })).toEqual([]);
    });

    it("are deleted by tombstone only: a draft that names one keeps its look", async () => {
      await put({ op: "put", table: "designs", record: design() });
      expect(codes(await refusal(store, { writes: [{ op: "delete", table: "designs", id: "des1" }] }))).toEqual(["tombstoneOnly"]);
      const later = stamp(Date.parse(NOW) + 1000);
      await put({ op: "tombstone", table: "designs", id: "des1", deletedAt: "2026-10-28T10:00:00.000Z", lastChange: later });
      expect(await store.get("designs", "des1")).toMatchObject({ deletedAt: "2026-10-28T10:00:00.000Z", lastChange: later });
    });
  });

  describe("the change feed", () => {
    it("reports each commit, in commit order, with what it changed", async () => {
      const heard: unknown[] = [];
      store.subscribe((commit) => heard.push(commit));
      const first = await put({ op: "put", table: "clients", record: client("c1") });
      await put(
        { op: "put", table: "clients", record: client("c2") },
        { op: "tombstone", table: "clients", id: "c1", deletedAt: NOW, lastChange: STAMP },
      );
      expect(first).toEqual({ seq: 1, changes: [{ table: "clients", id: "c1", op: "put" }] });
      expect(heard).toEqual([
        { seq: 1, changes: [{ table: "clients", id: "c1", op: "put" }] },
        {
          seq: 2,
          changes: [
            { table: "clients", id: "c2", op: "put" },
            { table: "clients", id: "c1", op: "tombstone" },
          ],
        },
      ]);
    });

    it("says nothing of a changeset that was refused", async () => {
      const heard: unknown[] = [];
      store.subscribe((commit) => heard.push(commit));
      await refusal(store, {
        writes: [{ op: "put", table: "clients", record: client("c1", { name: "" }) }],
      });
      await put({ op: "put", table: "clients", record: client("c1") });
      expect(heard).toEqual([{ seq: 1, changes: [{ table: "clients", id: "c1", op: "put" }] }]);
    });

    it("reports concurrent commits in the order they committed", async () => {
      const heard: number[] = [];
      store.subscribe((commit) => heard.push(commit.seq));
      const commits = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          put({ op: "put", table: "clients", record: client(`c${i}`) }),
        ),
      );
      expect(commits.map((c) => c.seq).sort()).toEqual([1, 2, 3, 4, 5]);
      expect(heard).toEqual([1, 2, 3, 4, 5]);
    });

    it("stops after unsubscribing, and a listener that throws does not stop the others", async () => {
      await catchingUncaught(async (thrown) => {
        const heard: number[] = [];
        store.subscribe(() => {
          throw new Error("a listener's own bug");
        });
        const stop = store.subscribe((commit) => heard.push(commit.seq));
        await put({ op: "put", table: "clients", record: client("c1") });
        stop();
        await put({ op: "put", table: "clients", record: client("c2") });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(heard).toEqual([1]);
        expect(thrown).toEqual([
          expect.objectContaining({ message: "a listener's own bug" }),
          expect.anything(),
        ]);
        expect(await store.get("clients", "c2")).toBeDefined();
      });
    });
  });

  describe("the device id", () => {
    it("is a valid id, the same on every call", async () => {
      const id = await store.deviceId();
      expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect(await store.deviceId()).toBe(id);
    });
  });
});
