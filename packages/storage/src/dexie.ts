import Dexie, { type EntityTable, type Table } from "dexie";
import {
  AcronymTakenError,
  type AnnexBytes,
  type Client,
  type Invoice,
  type Profile,
  type Template,
} from "@inevoice/core";
import { planAnnexBytes, type StorageAdapter } from "./adapter";
import {
  fingerprint,
  rowCount,
  splitAnnexBytes,
  uniqueAcronyms,
  withIssueDate,
  type AnnexBlobRow,
} from "./migrations";

const PROFILE_KEY = "profile";

/** The app's database. */
const DATABASE_NAME = "inevoice";

/**
 * Where every build before the rename to Inevoice (2026-10-26) kept the app's
 * data. The old name has to stay here, and only here: a browser that last ran
 * one of those builds has the user's invoices under it and nowhere else, and
 * the first open of a later build moves them into `DATABASE_NAME`
 * (`openMoving`). Delete it, and the move with it, only once no build that
 * wrote it can still be in use, or when a later migration (M3's storage port)
 * takes over reading it — and say so in that change: removing it early does
 * not fail, it silently shows an empty app over data that is still there.
 */
const FORMER_DATABASE_NAME = "invoice-maker";

class InvoiceDB extends Dexie {
  invoices!: EntityTable<Invoice, "id">;
  /** Annex PDFs, apart from the invoice row that lists them. */
  annexBlobs!: Table<AnnexBlobRow, [invoiceId: string, annexId: string]>;
  clients!: EntityTable<Client, "id">;
  templates!: EntityTable<Template, "id">;
  kv!: EntityTable<{ key: string; value: unknown }, "key">;

  constructor(name: string) {
    super(name);

    // v1: annex Blobs lived inline on the invoice record.
    this.version(1).stores({
      invoices: "id, clientId, updatedAt",
      clients: "id, acronym",
      templates: "id",
      kv: "key",
    });

    // v2: annex bytes get their own table. The key is compound on purpose — an
    // import duplicates a colliding invoice under a fresh id but keeps its
    // annex ids, so keying on the annex id alone would let the copy overwrite
    // the original's bytes, and deleting the copy would then take them with it.
    // The invoice id leads, so "this invoice's annexes" is a key-range read.
    this.version(2)
      .stores({ annexBlobs: "[invoiceId+annexId]" })
      .upgrade(async (tx) => {
        const invoices = tx.table("invoices");
        const blobs: AnnexBlobRow[] = [];
        for (const row of await invoices.toArray()) {
          const split = splitAnnexBytes(row);
          blobs.push(...split.blobs);
          await invoices.put(split.invoice);
        }
        await tx.table("annexBlobs").bulkPut(blobs);
        // Left behind by builds that stored the built-in presets as rows.
        await tx.table("kv").delete("flag:templates-seeded");
      });

    // v3: no schema change — make the rows fit the constraints v4 and the
    // domain now assume. It has to be its own version: Dexie creates a
    // version's indexes *before* running its upgrade, so de-duplicating
    // acronyms in the version that adds the unique index would be too late.
    this.version(3).upgrade(async (tx) => {
      const invoices = tx.table<Invoice, string>("invoices");
      await invoices.bulkPut((await invoices.toArray()).map(withIssueDate));
      const clients = tx.table<Client, string>("clients");
      await clients.bulkPut(uniqueAcronyms(await clients.toArray()));
    });

    // v4: acronyms are unique, and the database says so.
    this.version(4).stores({ clients: "id, &acronym" });
  }
}

// ---- moving a database from its former name --------------------------------

/**
 * The tables of the v4 schema. A move copies exactly these, and refuses a
 * database with any other — so a version that adds a table adds it here.
 */
const TABLES = ["invoices", "annexBlobs", "clients", "templates", "kv"] as const;

type Rows = Record<(typeof TABLES)[number], unknown[]>;

/** What opening the adapter did about the database it moves from, if any. */
export interface OpenReport {
  /**
   * Rows this open copied in. Above 0 only for the one open that created the
   * database from the former one — never for a later open, a second tab, or a
   * database that already existed.
   */
  copiedRows: number;
  /**
   * The former database once this open is done:
   * - `none` — there was none;
   * - `deleted` — gone, and everything it held is in this database;
   * - `pending` — everything it held is in this database, but it could not be
   *   deleted yet (another connection holds it open, or the delete failed);
   *   the next open deletes it;
   * - `kept` — it holds rows this database never received (an older build
   *   wrote them after the move, or this database existed first), so it was
   *   left exactly as it was. Nothing in the app deletes it.
   */
  former: "none" | "deleted" | "pending" | "kept";
}

/**
 * Written into the new database in the same transaction as the copy: proof
 * that the copy committed, and the fingerprint of what was copied, so a later
 * open can tell whether a former database still there is the one copied.
 */
interface MoveRecord {
  from: string;
  movedAt: string;
  rows: number;
  fingerprint: string;
}

const moveRecordKey = (from: string) => `moved-from:${from}`;

/** The move could not finish. The former database is untouched by it. */
export class DatabaseMoveError extends Error {
  constructor(from: string, to: string, cause: unknown) {
    super(
      `Could not move the data stored as "${from}" into "${to}" (${
        cause instanceof Error ? cause.message : String(cause)
      }). Nothing was deleted.`,
      { cause },
    );
    this.name = "DatabaseMoveError";
  }
}

/** Every row of every table, in one read transaction: one consistent state. */
async function readTables(db: InvoiceDB): Promise<Rows> {
  return db.transaction("r", TABLES, async () => {
    const rows = {} as Rows;
    for (const table of TABLES) rows[table] = await db.table(table).toArray();
    return rows;
  });
}

/**
 * The former database's rows, upgraded to v4 first — or `undefined` when it
 * no longer exists (another tab finished the move first).
 *
 * It is looked at before it is opened with this schema: one a newer build
 * wrote may hold rows in a shape this build does not know, or tables it would
 * not copy and then delete with it — and Dexie would open it anyway, patching
 * its schema in place. Opened without a schema, Dexie changes nothing.
 *
 * Opening it with this schema then runs the v1 → v4 upgrades on it in place,
 * in their own versionchange transaction (an aborted upgrade leaves it at its
 * old version), so what is copied is always v4 rows and the new database
 * never needs an upgrade path of its own.
 */
async function readFormer(name: string): Promise<Rows | undefined> {
  const look = new Dexie(name, { addons: [] });
  try {
    await look.open();
  } catch (err) {
    if (err instanceof Dexie.NoSuchDatabaseError) return undefined;
    throw err;
  }
  // Dexie stores version n as n × 10 (plus one per schema it patched in
  // place) and reports it divided back: 4.1 is still v4.
  const version = look.verno;
  const unknown = look.tables.map((t) => t.name).filter((t) => !TABLES.some((k) => k === t));
  look.close();
  if (Math.floor(version) > 4) throw new Error(`it is at version ${version}`);
  if (unknown.length > 0) {
    throw new Error(`it has tables this build does not know: ${unknown.join(", ")}`);
  }

  const former = new InvoiceDB(name);
  try {
    await former.open();
    return await readTables(former);
  } finally {
    former.close();
  }
}

/**
 * Rewrites the move record with strict durability, so the copy is on disk
 * before the former database is deleted. Browsers may report a commit before flushing it,
 * and where each database is its own file, the delete could reach the disk
 * first and a power cut lose both. One small transaction, once.
 */
async function flush(db: InvoiceDB, record: MoveRecord): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const tx = db.backendDB().transaction("kv", "readwrite", { durability: "strict" });
    tx.objectStore("kv").put({ key: moveRecordKey(record.from), value: record });
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("flush aborted"));
  });
}

/**
 * Deletes a database. A delete blocked by a connection that will not close
 * stays queued and completes when that connection closes — so blocked is
 * reported, not waited for: opening the app must not hang on housekeeping.
 */
function deleteDatabase(name: string): Promise<"deleted" | "pending"> {
  return new Promise((resolve, reject) => {
    const doomed = new Dexie(name, { addons: [] });
    doomed.on("blocked", () => resolve("pending"));
    doomed.delete().then(() => resolve("deleted"), reject);
  });
}

/**
 * Whether the former database may go: only when it is empty, or still holds
 * exactly what this database's move record says was copied. Anything else —
 * no record, a different fingerprint — means rows that are nowhere else.
 */
async function settleFormer(db: InvoiceDB, from: string): Promise<OpenReport["former"]> {
  try {
    const record = (await db.kv.get(moveRecordKey(from)))?.value as MoveRecord | undefined;
    const current = await readFormer(from);
    if (current === undefined) return "deleted";
    if (rowCount(current) > 0 && record?.fingerprint !== fingerprint(current)) return "kept";
    return await deleteDatabase(from);
  } catch (err) {
    // Everything the former database held is already here (or it would be
    // "kept"); only removing it failed, and the next open tries again.
    console.warn(`Could not delete the former database "${from}"; will retry.`, err);
    return "pending";
  }
}

/**
 * Opens `name`; when `from` exists, first moves its rows in.
 *
 * Exactly once, by construction: the copy runs in Dexie's `populate`, which
 * fires only inside the versionchange transaction that creates the database.
 * IndexedDB queues opens of one database and runs that transaction for the
 * first only, so of two tabs opening together one creates and copies and the
 * other finds the database made; a database that already exists — moved
 * earlier, or created by a build that had nothing to move — is never written
 * by the move, so nothing in it is overwritten. No Web Lock is needed for
 * that, which is also why the Node tests exercise the real mechanism rather
 * than a stand-in for one.
 *
 * Nothing is lost at any step:
 * 1. Read the former database (`readFormer`): refuse it if a newer build
 *    wrote it, else upgrade it to v4 in place (an aborted upgrade leaves it
 *    at its old version). Nothing else is written.
 * 2. Create the new database, copy, verify the copy against the fingerprint
 *    of what was read, and write the move record — one transaction. A crash
 *    or an error aborts it whole, and IndexedDB does not keep a database
 *    whose creation aborted (or keeps it at version 0, which the next open
 *    creates again): the next open starts over from step 1.
 * 3. Flush, then delete the former database — only if it is empty or
 *    unchanged since step 1 (`settleFormer`). A crash here leaves both
 *    databases; the next open finds the move record and finishes the delete.
 *
 * The former database is read whenever it exists, even if the new one seems
 * to exist too: `populate` may still fire (a creation that aborted), and it
 * must never create the new database empty while the former one holds data.
 */
async function openMoving(
  name: string,
  from: string | undefined,
): Promise<{ db: InvoiceDB; report: OpenReport }> {
  if (from === undefined || !(await Dexie.getDatabaseNames()).includes(from)) {
    const db = new InvoiceDB(name);
    await db.open();
    return { db, report: { copiedRows: 0, former: "none" } };
  }

  let read: Rows | undefined;
  try {
    read = await readFormer(from);
  } catch (err) {
    throw new DatabaseMoveError(from, name, err);
  }
  // Listed a moment ago and gone now: another tab moved it, and deleted it
  // only after its copy was in.
  if (read === undefined) return openMoving(name, undefined);
  const rows = read;
  const record: MoveRecord = {
    from,
    movedAt: new Date().toISOString(),
    rows: rowCount(rows),
    fingerprint: fingerprint(rows),
  };

  let copiedRows = 0;
  let copyFailure: unknown;
  const db = new InvoiceDB(name);
  db.on("populate", (tx) => {
    if (record.rows === 0) return;
    // Dexie ignores what a populate handler returns: a rejected copy would
    // let the transaction commit a partial database with no move record —
    // one the next open takes as already moved. So a failure aborts the
    // transaction itself, which is what makes the copy all-or-nothing.
    const copy = async () => {
      for (const table of TABLES) await tx.table(table).bulkAdd(rows[table]);
      const written = {} as Rows;
      for (const table of TABLES) written[table] = await tx.table(table).toArray();
      if (fingerprint(written) !== record.fingerprint) {
        throw new Error("the copy does not match what was read");
      }
      await tx.table("kv").put({ key: moveRecordKey(from), value: record });
      copiedRows = record.rows;
    };
    copy().catch((err: unknown) => {
      copyFailure = err;
      tx.abort();
    });
  });
  try {
    await db.open();
  } catch (err) {
    throw new DatabaseMoveError(from, name, copyFailure ?? err);
  }
  // The abort came too late to undo the copy: never run on a database known
  // to be wrong. (Every step above chains a request, so it cannot.)
  if (copyFailure !== undefined) {
    db.close();
    throw new DatabaseMoveError(from, name, copyFailure);
  }

  if (copiedRows > 0) {
    try {
      await flush(db, record);
    } catch (err) {
      // The copy committed and is readable, but is not known to be on disk:
      // the former database stays, and the next open deletes it.
      console.warn(`Could not flush the move from "${from}"; keeping it for now.`, err);
      return { db, report: { copiedRows, former: "pending" } };
    }
  }
  return { db, report: { copiedRows, former: await settleFormer(db, from) } };
}

/**
 * The IndexedDB adapter. It opens its database on first use — every method
 * waits for that — and opening includes the move from a former database, so
 * nothing can read or write the database before the move is settled.
 */
export class DexieAdapter implements StorageAdapter {
  private readonly name: string;
  private readonly movesFrom: string | undefined;
  private opening: Promise<{ db: InvoiceDB; report: OpenReport }> | undefined;

  /**
   * With no name: the app's own database, `"inevoice"`, into which the
   * database of the builds before the rename is moved. With a name (tests):
   * that database, moving `options.movesFrom` into it if given.
   */
  constructor(name?: string, options: { movesFrom?: string } = {}) {
    this.name = name ?? DATABASE_NAME;
    this.movesFrom = name === undefined ? FORMER_DATABASE_NAME : options.movesFrom;
  }

  /**
   * Opens the database, moving the former one in first. Idempotent: every
   * caller gets the same open. Rejects with `DatabaseMoveError` when the move
   * cannot finish — the former database is left as it was, and the next call
   * tries again — and with Dexie's error when the database cannot be opened.
   */
  async open(): Promise<OpenReport> {
    return (await this.opened()).report;
  }

  private opened() {
    this.opening ??= openMoving(this.name, this.movesFrom).catch((err: unknown) => {
      this.opening = undefined; // a later call tries again
      throw err;
    });
    return this.opening;
  }

  private async db(): Promise<InvoiceDB> {
    return (await this.opened()).db;
  }

  /** Every stored annex of one invoice: a range over the compound key. */
  private annexBlobsOf(db: InvoiceDB, invoiceId: string) {
    return db.annexBlobs
      .where("[invoiceId+annexId]")
      .between([invoiceId, Dexie.minKey], [invoiceId, Dexie.maxKey]);
  }

  async getInvoice(id: string) {
    const db = await this.db();
    return db.invoices.get(id);
  }
  async putInvoice(invoice: Invoice, newAnnexBytes?: AnnexBytes) {
    const db = await this.db();
    await db.transaction("rw", db.invoices, db.annexBlobs, async () => {
      // Keys only: deciding what to write must not read a single PDF.
      const storedKeys = await this.annexBlobsOf(db, invoice.id).primaryKeys();
      const { put, remove } = planAnnexBytes(
        invoice,
        storedKeys.map(([, annexId]) => annexId),
        newAnnexBytes,
      );
      await db.annexBlobs.bulkDelete(remove.map((annexId) => [invoice.id, annexId]));
      await db.annexBlobs.bulkPut(
        put.map(([annexId, data]) => ({ invoiceId: invoice.id, annexId, data })),
      );
      await db.invoices.put(invoice);
    });
  }
  async deleteInvoice(id: string) {
    const db = await this.db();
    await db.transaction("rw", db.invoices, db.annexBlobs, async () => {
      await this.annexBlobsOf(db, id).delete();
      await db.invoices.delete(id);
    });
  }
  async listInvoices() {
    const db = await this.db();
    return db.invoices.orderBy("updatedAt").reverse().toArray();
  }
  async getAnnexBytes(invoiceId: string) {
    const db = await this.db();
    const rows = await this.annexBlobsOf(db, invoiceId).toArray();
    return new Map(rows.map((row) => [row.annexId, row.data]));
  }

  async getClient(id: string) {
    const db = await this.db();
    return db.clients.get(id);
  }
  async putClient(client: Client) {
    const db = await this.db();
    try {
      await db.clients.put(client);
    } catch (err) {
      // The unique index on `acronym` is the only constraint this table has.
      if (err instanceof Dexie.ConstraintError) throw new AcronymTakenError(client.acronym);
      throw err;
    }
  }
  async deleteClient(id: string) {
    const db = await this.db();
    await db.clients.delete(id);
  }
  async listClients() {
    const db = await this.db();
    const clients = await db.clients.toArray();
    return clients.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getProfile() {
    const db = await this.db();
    const row = await db.kv.get(PROFILE_KEY);
    return row?.value as Profile | undefined;
  }
  async setProfile(profile: Profile) {
    const db = await this.db();
    await db.kv.put({ key: PROFILE_KEY, value: profile });
  }

  async listTemplates() {
    const db = await this.db();
    return db.templates.toArray();
  }
  async putTemplate(template: Template) {
    const db = await this.db();
    await db.templates.put(template);
  }
  async deleteTemplate(id: string) {
    const db = await this.db();
    await db.templates.delete(id);
  }

  async clearAll() {
    const db = await this.db();
    await Promise.all([
      db.invoices.clear(),
      db.annexBlobs.clear(),
      db.clients.clear(),
      db.templates.clear(),
      db.kv.clear(),
    ]);
  }
}
