import "fake-indexeddb/auto";
import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { draft, issued, issueWrites } from "./fixtures";
import { BYTES_STORE, libraryDB, STORES } from "./database";
import { IndexedDbStorage } from "./indexeddb";

/**
 * What the IndexedDB adapter guarantees beyond the contract suite: that the
 * database itself holds the rules a database can hold, whatever writes to it.
 */

describe("the IndexedDB database's own unique indexes", () => {
  it("refuse a second issued document with a taken number or sequence, past every rule", async () => {
    const name = `v3-${crypto.randomUUID()}`;
    const store = new IndexedDbStorage(name);
    await store.apply({ writes: await issueWrites(draft("doc1"), 1) });
    store.close();

    // Straight into the store, as a bug or another build might: no rules run.
    const db = libraryDB(name);
    const documents = db.table(STORES.documents);
    const sameNumber = issued(draft("doc2"), 2, { number: "ACME-26-0001" });
    const sameSequence = issued(draft("doc3"), 1, { number: "ACME-26-0099" });
    await expect(documents.put(sameNumber)).rejects.toBeInstanceOf(Dexie.ConstraintError);
    await expect(documents.put(sameSequence)).rejects.toBeInstanceOf(Dexie.ConstraintError);
    // Drafts have neither key, so any number of them never collide.
    await documents.bulkPut([draft("d1"), draft("d2"), draft("d3")]);
    expect(await documents.count()).toBe(4);
    db.close();
  });
});

describe("asset bytes", () => {
  it("are stored apart from asset metadata, so listing assets reads no PDF", async () => {
    const name = `v3-${crypto.randomUUID()}`;
    const store = new IndexedDbStorage(name);
    await store.apply({ writes: await issueWrites(draft("doc1"), 1) });
    store.close();

    const db = libraryDB(name);
    const [meta] = await db.table(STORES.assets).toArray();
    expect(Object.keys(meta as object).sort()).toEqual([
      "hash",
      "mediaType",
      "originalName",
      "size",
    ]);
    const [row] = await db.table(BYTES_STORE).toArray();
    expect((row as { bytes: unknown }).bytes).toBeInstanceOf(Blob);
    db.close();
  });
});
