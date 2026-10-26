import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AcronymTakenError,
  newId,
  newInvoice,
  SCHEMA_VERSION,
  type Client,
  type Invoice,
  type Profile,
  type Template,
} from "@inevoice/core";
import { DatabaseMoveError, DexieAdapter } from "./dexie";

/**
 * Moving a database written under another name into the adapter's own — what
 * the rename to Inevoice needs, since every build before it stored everything
 * in a database called "invoice-maker". Each case opens databases built the way
 * an older build left them; the names are random so cases cannot see each other.
 */

function pdf(...bytes: number[]): Blob {
  return new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: "application/pdf" });
}

async function bytesOf(blob: Blob | undefined): Promise<number[]> {
  return blob ? [...new Uint8Array(await blob.arrayBuffer())] : [];
}

afterEach(() => {
  vi.restoreAllMocks();
});

function names() {
  return { from: `old-${newId()}`, to: `new-${newId()}` };
}

async function exists(name: string): Promise<boolean> {
  return (await Dexie.getDatabaseNames()).includes(name);
}

/** The rows a v4 build would have stored for one user: every table has some. */
function fixture() {
  const client: Client = {
    id: "c1",
    name: "Kestrel Labs",
    acronym: "MM",
    createdAt: "2026-01-02T03:04:05.000Z",
  };
  const withAnnexes: Invoice = newInvoice(undefined, {
    id: "inv-1",
    clientId: "c1",
    number: "MM-001",
    annexes: [
      { id: "a1", title: "Survey", fileName: "survey.pdf", sizeBytes: 3 },
      { id: "a2", title: "Timesheet", fileName: "ts.pdf", sizeBytes: 1 },
    ],
  });
  const plain: Invoice = newInvoice(undefined, { id: "inv-2", number: "MM-002" });
  const template: Template = {
    id: "t1",
    name: "Mine",
    slots: {
      header: "header/B",
      parties: "parties/A",
      items: "items/A",
      totals: "totals/A",
      footer: "footer/A",
    },
  };
  const profile: Profile = { from: { name: "Me" }, footer: {} };
  return {
    invoices: [withAnnexes, plain],
    annexBlobs: [
      { invoiceId: "inv-1", annexId: "a1", data: pdf(1, 2, 3) },
      { invoiceId: "inv-1", annexId: "a2", data: pdf(9) },
    ],
    clients: [client],
    templates: [template],
    kv: [{ key: "profile", value: profile }],
  };
}

/** Create a database the way the v4 build created one, and fill it. */
async function seedV4(name: string, rows: ReturnType<typeof fixture>): Promise<void> {
  const db = new Dexie(name);
  db.version(4).stores({
    invoices: "id, clientId, updatedAt",
    annexBlobs: "[invoiceId+annexId]",
    clients: "id, &acronym",
    templates: "id",
    kv: "key",
  });
  await db.open();
  await db.transaction("rw", db.tables, async () => {
    for (const [table, list] of Object.entries(rows)) await db.table(table).bulkAdd(list);
  });
  db.close();
}

/** What a database holds, read without declaring a schema (so it is never created). */
async function rowsIn(name: string): Promise<Record<string, unknown[]>> {
  const db = new Dexie(name);
  await db.open();
  const rows: Record<string, unknown[]> = {};
  for (const table of db.tables) rows[table.name] = await table.toArray();
  db.close();
  return rows;
}

/** Every row the adapter returns, annex bytes as numbers: what the user would see. */
async function contents(store: DexieAdapter) {
  const invoices = await store.listInvoices();
  return {
    invoices: [...invoices].sort((a, b) => a.id.localeCompare(b.id)),
    annexBytes: await Promise.all(
      invoices.map(async (inv) => {
        const bytes = await store.getAnnexBytes(inv.id);
        return [inv.id, await Promise.all([...bytes].map(async ([id, b]) => [id, await bytesOf(b)]))];
      }),
    ),
    clients: await store.listClients(),
    templates: await store.listTemplates(),
    profile: await store.getProfile(),
  };
}

describe("moving a v4 database", () => {
  it("copies every row and annex byte into the new database, then deletes the old one", async () => {
    const { from, to } = names();
    const rows = fixture();
    await seedV4(from, rows);

    const store = new DexieAdapter(to, { movesFrom: from });
    expect(await store.open()).toEqual({ copiedRows: 7, former: "deleted" });

    const moved = await contents(store);
    expect(moved.invoices).toEqual([...rows.invoices].sort((a, b) => a.id.localeCompare(b.id)));
    expect(Object.fromEntries(moved.annexBytes.map(([id, list]) => [id, list]))).toEqual({
      "inv-1": [
        ["a1", [1, 2, 3]],
        ["a2", [9]],
      ],
      "inv-2": [],
    });
    expect(moved.clients).toEqual(rows.clients);
    expect(moved.templates).toEqual(rows.templates);
    expect(moved.profile).toEqual(rows.kv[0]!.value);
    expect(await exists(from)).toBe(false);
  });
});

describe("the app's database", () => {
  it('is "inevoice", and takes in what builds before the rename stored as "invoice-maker"', async () => {
    const rows = fixture();
    await seedV4("invoice-maker", rows);

    const store = new DexieAdapter();
    expect(await store.open()).toEqual({ copiedRows: 7, former: "deleted" });

    expect((await store.listInvoices()).map((i) => i.id).sort()).toEqual(["inv-1", "inv-2"]);
    expect(await exists("inevoice")).toBe(true);
    expect(await exists("invoice-maker")).toBe(false);
  });
});

describe("when the new database already holds data", () => {
  it("never overwrites it, and leaves the old database as it was", async () => {
    const { from, to } = names();
    const current = newInvoice(undefined, { id: "inv-1", number: "NEW-001" });
    await new DexieAdapter(to).putInvoice(current);
    const rows = fixture();
    await seedV4(from, rows);

    const store = new DexieAdapter(to, { movesFrom: from });
    expect(await store.open()).toEqual({ copiedRows: 0, former: "kept" });

    expect((await store.listInvoices()).map((i) => [i.id, i.number])).toEqual([
      ["inv-1", "NEW-001"],
    ]);
    expect(await store.getProfile()).toBeUndefined();
    const old = await rowsIn(from);
    expect(old.invoices).toEqual(rows.invoices);
    expect(old.clients).toEqual(rows.clients);
    expect(old.kv).toEqual(rows.kv);
    expect(old.annexBlobs).toHaveLength(2);
  });
});

describe("when the old database changed after it was moved", () => {
  it("leaves it alone: an older build wrote to it, and nothing of that is in the new one", async () => {
    const { from, to } = names();
    await seedV4(from, fixture());
    await new DexieAdapter(to, { movesFrom: from }).open();
    expect(await exists(from)).toBe(false);

    // A build from before the rename opens its database again — creating an
    // empty one, since the old one is gone — and the user types into it.
    const later = fixture();
    later.invoices = [newInvoice(undefined, { id: "inv-9", number: "MM-009" })];
    later.annexBlobs = [];
    await seedV4(from, later);

    const store = new DexieAdapter(to, { movesFrom: from });
    expect(await store.open()).toEqual({ copiedRows: 0, former: "kept" });

    expect((await store.listInvoices()).map((i) => i.id).sort()).toEqual(["inv-1", "inv-2"]);
    expect((await rowsIn(from)).invoices).toEqual(later.invoices);
  });
});

/** An invoice row exactly as a schema-version-1 build wrote it: annex bytes inline. */
function rowV1(id: string, attachments: unknown[] = [], issueDate?: string) {
  return {
    schemaVersion: 1,
    id,
    status: "draft",
    language: "en",
    currency: "USD",
    number: "MM-001",
    ...(issueDate === undefined ? {} : { issueDate }),
    from: {},
    billTo: { name: "Kestrel Labs" },
    items: [{ id: "i1", title: "Work", qty: 1, unitPrice: 100, taxPct: 0, annexRefs: [] }],
    footer: {},
    slots: {
      header: "header/A",
      parties: "parties/A",
      items: "items/A",
      totals: "totals/A",
      footer: "footer/A",
    },
    attachments,
    createdAt: "2026-03-14T09:00:00.000Z",
    updatedAt: "2026-03-14T09:00:00.000Z",
  };
}

/** Create a database the way the v1 build declared it, and fill it. */
async function seedV1(name: string, fill: (db: Dexie) => Promise<unknown>): Promise<void> {
  const db = new Dexie(name);
  db.version(1).stores({
    invoices: "id, clientId, updatedAt",
    clients: "id, acronym",
    templates: "id",
    kv: "key",
  });
  await db.open();
  await fill(db);
  db.close();
}

/** Version and tables of a database as stored, read without declaring a schema. */
async function schemaOf(name: string) {
  const db = new Dexie(name);
  await db.open();
  const schema = {
    version: db.verno,
    tables: db.tables
      .map((t) => [t.name, t.schema.primKey.src, t.schema.indexes.map((i) => i.src).sort()])
      .sort(),
  };
  db.close();
  return schema;
}

describe("moving a database an older build left at v1", () => {
  async function seedOld(name: string) {
    await seedV1(name, async (db) => {
      await db.table("invoices").bulkPut([
        rowV1(
          "with-annexes",
          [
            { id: "a1", letter: "A", title: "Survey", fileName: "survey.pdf", data: pdf(1, 2, 3) },
            { id: "a2", letter: "B", title: "Timesheet", fileName: "ts.pdf", data: pdf(9) },
          ],
          "2026-03-15",
        ),
        rowV1("undated"),
      ]);
      await db.table("clients").bulkPut([
        { id: "first", name: "Acme Inc", acronym: "AI", createdAt: "2026-01-01T00:00:00.000Z" },
        { id: "second", name: "Alpha", acronym: "AI", createdAt: "2026-02-01T00:00:00.000Z" },
      ]);
      await db.table("kv").put({ key: "profile", value: { from: { name: "Me" }, footer: {} } });
    });
  }

  it("upgrades it to v4 first, then moves the upgraded rows", async () => {
    const { from, to } = names();
    await seedOld(from);

    const store = new DexieAdapter(to, { movesFrom: from });
    // 2 invoices, their 2 annexes' bytes, 2 clients, the profile.
    expect(await store.open()).toEqual({ copiedRows: 7, former: "deleted" });

    const converted = (await store.getInvoice("with-annexes"))!;
    expect(converted.schemaVersion).toBe(SCHEMA_VERSION);
    expect(converted.annexes.map((a) => [a.id, a.sizeBytes])).toEqual([
      ["a1", 3],
      ["a2", 1],
    ]);
    const bytes = await store.getAnnexBytes("with-annexes");
    expect(await bytesOf(bytes.get("a1"))).toEqual([1, 2, 3]);
    expect(await bytesOf(bytes.get("a2"))).toEqual([9]);
    expect((await store.getInvoice("undated"))?.issueDate).toBe("2026-03-14");
    expect((await store.listClients()).map((c) => [c.id, c.acronym])).toEqual([
      ["first", "AI"],
      ["second", "AI2"],
    ]);
    await expect(
      store.putClient({ id: "third", name: "Atlas", acronym: "AI", createdAt: "2026-04-01T00:00:00.000Z" }),
    ).rejects.toBeInstanceOf(AcronymTakenError);
    expect(await store.getProfile()).toEqual({ from: { name: "Me" }, footer: {} });
    expect(await exists(from)).toBe(false);
  });

  it("creates the new database with exactly the schema an in-place upgrade gives", async () => {
    const { from, to } = names();
    await seedOld(from);
    await new DexieAdapter(to, { movesFrom: from }).open();

    const inPlace = `in-place-${newId()}`;
    await seedOld(inPlace);
    await new DexieAdapter(inPlace).open();

    const moved = await schemaOf(to);
    expect(moved.version).toBe(4);
    expect(moved).toEqual(await schemaOf(inPlace));
  });

  it("leaves it at v1, untouched, when its upgrade fails — and moves nothing", async () => {
    const { from, to } = names();
    await seedV1(from, async (db) => {
      // No issue date and no creation date: the v3 backfill cannot run.
      const { createdAt: _none, ...broken } = rowV1("broken");
      await db.table("invoices").put(broken);
    });

    const store = new DexieAdapter(to, { movesFrom: from });
    await expect(store.open()).rejects.toBeInstanceOf(DatabaseMoveError);
    await expect(store.listInvoices()).rejects.toBeInstanceOf(DatabaseMoveError);

    expect((await schemaOf(from)).version).toBe(1);
    expect(((await rowsIn(from)).invoices as Array<{ id: string }>).map((i) => i.id)).toEqual([
      "broken",
    ]);
    expect(await exists(to)).toBe(false);
  });
});

describe("opening with no old database", () => {
  it("creates an empty new database and does not create the old one", async () => {
    const { from, to } = names();
    const store = new DexieAdapter(to, { movesFrom: from });
    expect(await store.open()).toEqual({ copiedRows: 0, former: "none" });
    expect(await store.listInvoices()).toEqual([]);
    expect(await exists(to)).toBe(true);
    expect(await exists(from)).toBe(false);
  });
});

describe("a failure between the copy and the delete", () => {
  it("loses nothing, and the next open finishes the move", async () => {
    const { from, to } = names();
    const rows = fixture();
    await seedV4(from, rows);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deleteDatabase = indexedDB.deleteDatabase.bind(indexedDB);
    const killed = vi.spyOn(indexedDB, "deleteDatabase").mockImplementation((name) => {
      if (name === from) throw new Error("the tab was killed");
      return deleteDatabase(name);
    });

    const first = new DexieAdapter(to, { movesFrom: from });
    expect(await first.open()).toEqual({ copiedRows: 7, former: "pending" });
    expect(warn).toHaveBeenCalled();
    killed.mockRestore();

    // Both hold everything: the copy committed, the original was not touched.
    expect((await rowsIn(from)).invoices).toEqual(rows.invoices);
    expect((await first.listInvoices()).length).toBe(2);

    const next = new DexieAdapter(to, { movesFrom: from });
    expect(await next.open()).toEqual({ copiedRows: 0, former: "deleted" });
    expect(await exists(from)).toBe(false);
    expect((await next.listInvoices()).map((i) => i.id).sort()).toEqual(["inv-1", "inv-2"]);
    expect(await bytesOf((await next.getAnnexBytes("inv-1")).get("a1"))).toEqual([1, 2, 3]);
  });

  it("still finishes when the new database was edited in between", async () => {
    const { from, to } = names();
    await seedV4(from, fixture());
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deleteDatabase = indexedDB.deleteDatabase.bind(indexedDB);
    const failing = vi.spyOn(indexedDB, "deleteDatabase").mockImplementation((name) => {
      if (name === from) throw new Error("delete failed");
      return deleteDatabase(name);
    });
    const first = new DexieAdapter(to, { movesFrom: from });
    await first.open();
    failing.mockRestore();
    await first.deleteInvoice("inv-2");

    const next = new DexieAdapter(to, { movesFrom: from });
    expect(await next.open()).toEqual({ copiedRows: 0, former: "deleted" });
    expect((await next.listInvoices()).map((i) => i.id)).toEqual(["inv-1"]);
  });
});

describe("an old database another connection holds open", () => {
  it("does not wait for it: the delete completes once that connection closes", async () => {
    const { from, to } = names();
    await seedV4(from, fixture());
    vi.spyOn(console, "warn").mockImplementation(() => {}); // Dexie reports the block
    // A connection that ignores "versionchange" (Dexie's would close itself).
    const holder = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(from);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    const store = new DexieAdapter(to, { movesFrom: from });
    expect(await store.open()).toEqual({ copiedRows: 7, former: "pending" });
    expect((await store.listInvoices()).length).toBe(2);

    holder.close();
    await vi.waitFor(async () => expect(await exists(from)).toBe(false));
  });
});

describe("a crash right after the copy commits", () => {
  it("leaves both databases whole, and the next open finishes from the move record", async () => {
    const { from, to } = names();
    await seedV4(from, fixture());
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // The first write after the copy is the strict flush; failing it stands
    // for the tab dying between the copy's commit and anything after it.
    const transaction = IDBDatabase.prototype.transaction;
    const killed = vi
      .spyOn(IDBDatabase.prototype, "transaction")
      .mockImplementation(function (this: IDBDatabase, stores, mode, options) {
        if (options?.durability === "strict") throw new Error("the tab was killed");
        return transaction.call(this, stores, mode, options);
      });

    const first = new DexieAdapter(to, { movesFrom: from });
    expect(await first.open()).toEqual({ copiedRows: 7, former: "pending" });
    killed.mockRestore();
    expect(await exists(from)).toBe(true);

    const next = new DexieAdapter(to, { movesFrom: from });
    expect(await next.open()).toEqual({ copiedRows: 0, former: "deleted" });
    expect((await next.listInvoices()).length).toBe(2);
  });
});

/**
 * Makes the first write to `table` in database `name` fail — a write that
 * dies in the middle of the copy. Dexie applies `Dexie.addons` to every
 * database it constructs, and DBCore middleware sees each write.
 */
function failFirstWrite(name: string, table: string): () => void {
  const addon = (db: Dexie) => {
    if (db.name !== name) return;
    let armed = true;
    db.use({
      stack: "dbcore",
      name: "fail-first-write",
      create: (down) => ({
        ...down,
        table: (tableName) => {
          const inner = down.table(tableName);
          if (tableName !== table) return inner;
          return {
            ...inner,
            mutate: (req) => {
              if (!armed) return inner.mutate(req);
              armed = false;
              return Promise.reject(new Error("the tab was killed mid-copy"));
            },
          };
        },
      }),
    });
  };
  Dexie.addons.push(addon);
  return () => void Dexie.addons.splice(Dexie.addons.indexOf(addon), 1);
}

describe("a failure during the copy", () => {
  it("leaves no new database, the old one whole, and the next open moves it", async () => {
    const { from, to } = names();
    const rows = fixture();
    await seedV4(from, rows);

    const restore = failFirstWrite(to, "annexBlobs");
    const first = new DexieAdapter(to, { movesFrom: from });
    const failure = await first.open().catch((err: unknown) => err);
    restore();
    expect(failure).toBeInstanceOf(DatabaseMoveError);
    expect((failure as Error).message).toContain("Nothing was deleted");

    expect(await exists(to)).toBe(false);
    const old = await rowsIn(from);
    expect(old.invoices).toEqual(rows.invoices);
    expect(old.annexBlobs).toHaveLength(2);

    const next = new DexieAdapter(to, { movesFrom: from });
    expect(await next.open()).toEqual({ copiedRows: 7, former: "deleted" });
    expect((await next.listInvoices()).length).toBe(2);
  });
});

describe("two tabs opening at once", () => {
  it("copies once: one creates the database from the old one, the other finds it made", async () => {
    const { from, to } = names();
    await seedV4(from, fixture());

    const a = new DexieAdapter(to, { movesFrom: from });
    const b = new DexieAdapter(to, { movesFrom: from });
    const reports = await Promise.all([a.open(), b.open()]);

    expect(reports.map((r) => r.copiedRows).sort()).toEqual([0, 7]);
    expect(reports.map((r) => r.former)).toEqual(["deleted", "deleted"]);
    expect(await exists(from)).toBe(false);
    for (const store of [a, b]) {
      expect((await store.listInvoices()).map((i) => i.id).sort()).toEqual(["inv-1", "inv-2"]);
    }
  });
});

describe("an old database a newer build wrote", () => {
  it("is refused, untouched, when it has a table this build does not know", async () => {
    const { from, to } = names();
    const db = new Dexie(from);
    db.version(5).stores({
      invoices: "id, clientId, updatedAt",
      annexBlobs: "[invoiceId+annexId]",
      clients: "id, &acronym",
      templates: "id",
      kv: "key",
      payments: "id",
    });
    await db.open();
    await db.table("payments").put({ id: "p1" });
    db.close();

    const store = new DexieAdapter(to, { movesFrom: from });
    await expect(store.open()).rejects.toBeInstanceOf(DatabaseMoveError);
    expect((await rowsIn(from)).payments).toEqual([{ id: "p1" }]);
    expect(await exists(to)).toBe(false);
  });

  it("is refused, untouched, when its version is above v4", async () => {
    const { from, to } = names();
    const db = new Dexie(from);
    db.version(5).stores({
      invoices: "id, clientId, updatedAt",
      annexBlobs: "[invoiceId+annexId]",
      clients: "id, &acronym",
      templates: "id",
      kv: "key",
    });
    await db.open();
    await db.table("invoices").put(newInvoice(undefined, { id: "v5" }));
    db.close();

    const store = new DexieAdapter(to, { movesFrom: from });
    await expect(store.open()).rejects.toBeInstanceOf(DatabaseMoveError);
    expect((await schemaOf(from)).version).toBe(5);
    expect(await exists(to)).toBe(false);
  });

  it("does not even patch its schema: it is refused before it is opened as v4", async () => {
    const { from, to } = names();
    const db = new Dexie(from);
    // v5 dropped an index v4 declares; opening it with the v4 schema would
    // make Dexie add the index back and bump the version.
    db.version(5).stores({
      invoices: "id",
      annexBlobs: "[invoiceId+annexId]",
      clients: "id, &acronym",
      templates: "id",
      kv: "key",
    });
    await db.open();
    db.close();
    const before = await schemaOf(from);

    await expect(new DexieAdapter(to, { movesFrom: from }).open()).rejects.toBeInstanceOf(
      DatabaseMoveError,
    );
    expect(await schemaOf(from)).toEqual(before);
  });
});
