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
  type DatabaseRows,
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

/**
 * The schema of every build so far — v1 to v4, with the upgrades between
 * them. The v3 adapter's database (`v3/indexeddb.ts`) is this one with its
 * own version declared on top, so a database any earlier build wrote reaches
 * the v3 tables through these same upgrades.
 */
export class InvoiceDB extends Dexie {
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
 * The tables a database's schema declares. For `InvoiceDB` that is the v4
 * tables: the copy, the fingerprint and every check below read this one list,
 * so a table a later version adds is moved without anyone remembering to.
 */
function tablesOf(db: Dexie): string[] {
  return db.tables.map((t) => t.name);
}

/** Dexie's own bookkeeping store, which it adds when it patches a schema in place. */
const DEXIE_META = "$meta";

/** What opening the adapter did about the database it moves from, if any. */
export interface OpenReport {
  /**
   * Rows this open copied in: above 0 only for the one open that moved the
   * former database. The app does not read it; it is the only way to see from
   * outside which of two tabs did the copy — "exactly once" made observable.
   */
  copiedRows: number;
  /**
   * The former database once this open is done:
   * - `none` — there was none (none was listed);
   * - `deleted` — gone; everything it held is in this database;
   * - `pending` — everything it held is in this database, but it is not gone
   *   yet: another connection holds it open, or a step failed. Whatever deletes
   *   it later — the check left queued for when that connection closes, or the
   *   next open — first checks again, where nothing else can write, that it
   *   holds nothing but what was copied;
   * - `kept` — it holds rows this database does not have (an older build wrote
   *   them after the copy, or this database had data of its own first), so it
   *   is left as it is. Nothing in the app deletes it.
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

const MOVE_RECORD_PREFIX = "moved-from:";
const moveRecordKey = (from: string) => `${MOVE_RECORD_PREFIX}${from}`;

/**
 * An error's name and message, without the noise of an empty message — and
 * for Dexie's wrapper of an aborted transaction, the error that aborted it.
 */
function describe(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  const inner: unknown = (cause as { inner?: unknown }).inner;
  if (inner instanceof Error) return describe(inner);
  const message = cause.message.trim();
  if (message === "" || message === cause.name) return cause.name;
  if (cause.name === "Error" || message.startsWith(cause.name)) return message;
  return `${cause.name}: ${message}`;
}

/**
 * The move could not finish. Nothing was deleted, and nothing of it was
 * committed to the new database: the former one still holds everything —
 * upgraded in place to v4 if it was older, which builds before the rename
 * read as well.
 */
export class DatabaseMoveError extends Error {
  constructor(from: string, to: string, cause: unknown) {
    super(
      `Could not move the data stored as "${from}" into "${to}" (${describe(cause)}). ` +
        "Nothing was deleted.",
      { cause },
    );
    this.name = "DatabaseMoveError";
  }
}

/** Every row of `tables`, in one read transaction: one consistent state. */
async function readTables(db: Dexie, tables: readonly string[]): Promise<DatabaseRows> {
  return db.transaction("r", tables, async () => {
    const rows: Record<string, unknown[]> = {};
    for (const table of tables) rows[table] = await db.table(table).toArray();
    return rows;
  });
}

function emptyRows(tables: readonly string[]): DatabaseRows {
  return Object.fromEntries(tables.map((table) => [table, []]));
}

/**
 * A database's stored version (Dexie's: n × 10, plus one per schema it patched
 * in place) and stores, or `undefined` when there is none. Opened raw, with
 * no version, which changes nothing in a database that is there.
 *
 * Not Dexie's schema-less open: for a database that is missing, Dexie aborts
 * the creation its open started and then deletes the database — without a
 * condition, after the abort. An older build's tab that recreates the
 * database and saves in that gap (its open queues right behind this one)
 * would have that save destroyed after it was reported done. Here the
 * creation is aborted and nothing else is done: nothing deletes anything.
 */
function look(name: string): Promise<{ version: number; stores: string[] } | undefined> {
  return new Promise((resolve, reject) => {
    let missing = false;
    const req = Dexie.dependencies.indexedDB.open(name);
    // Opened without a version, only a missing database needs an upgrade.
    req.onupgradeneeded = () => {
      missing = true;
      req.transaction!.abort();
    };
    req.onsuccess = () => {
      const db = req.result;
      const seen = { version: db.version, stores: [...db.objectStoreNames] };
      db.close();
      resolve(seen);
    };
    req.onerror = (event) => {
      event.preventDefault();
      if (missing) resolve(undefined);
      else reject(req.error ?? new Error(`could not open "${name}"`));
    };
  });
}

/**
 * The former database's rows, upgraded to v4 first — or `undefined` when it
 * no longer exists (another tab finished the move first).
 *
 * It is looked at before it is opened with this schema: one a newer build
 * wrote may hold rows in a shape this build does not know, or tables it would
 * not copy and then delete with it — and Dexie would open it anyway, patching
 * its schema in place.
 *
 * Opening it with this schema then runs the v1 → v4 upgrades on it in place,
 * in their own versionchange transaction (an aborted upgrade leaves it at its
 * old version), so what is copied is always v4 rows and the new database
 * never needs an upgrade path of its own. That upgrade waits for every other
 * connection to the database to close; while one does not, `onBlocked` is
 * called — and the wait goes on, so the move carries on by itself once it
 * closes.
 */
async function readFormer(name: string, onBlocked: () => void): Promise<DatabaseRows | undefined> {
  const seen = await look(name);
  if (seen === undefined) return undefined;
  const former = new InvoiceDB(name);
  const tables = tablesOf(former);
  // What `retireFormer` leaves when it emptied the database but did not get
  // to delete it. Checked before the version: each retire bumps the version
  // by one, so one whose delete kept failing climbs past v5 and would be
  // refused as a newer build's — over a database that holds nothing.
  if (seen.stores.length === 0) return emptyRows(tables);
  if (Math.floor(seen.version / 10) > former.verno) {
    throw new Error(`it is at version ${seen.version / 10}`);
  }
  const unknown = seen.stores.filter((t) => !tables.includes(t) && t !== DEXIE_META);
  if (unknown.length > 0) {
    throw new Error(`it has tables this build does not know: ${unknown.join(", ")}`);
  }

  former.on("blocked", () => onBlocked());
  try {
    await former.open();
    return await readTables(former, tables);
  } catch (err) {
    // Another tab may have finished the move in the meantime: its retire
    // emptied or deleted the database between the look above and this read,
    // which then fails. That is not a failed move — the data is moved — so
    // without this the app would stop on an error in a two-tab race.
    const again = await look(name).catch(() => seen);
    if (again === undefined) return undefined;
    if (again.stores.length === 0) return emptyRows(tables);
    throw err;
  } finally {
    former.close();
  }
}

/**
 * Copies `rows` into `db`, once, unless it was moved into before or holds
 * data of its own — all in one readwrite transaction over every table.
 *
 * Exactly once: IndexedDB runs readwrite transactions over the same tables
 * one at a time, so of two tabs moving at once the second finds the first's
 * move record and copies nothing. No Web Lock is needed for that, which is
 * also why the Node tests exercise the real mechanism rather than a stand-in.
 * All or nothing: a failed write or a read-back that differs from what was
 * read aborts the transaction, and the database is as it was.
 *
 * "Moved before" means this database holds a move record from `from`
 * (`clearAll` keeps those, so wiping the data does not bring the old rows
 * back). A database with no record and no rows has nothing to overwrite — a
 * build that had nothing to move created it, or one listing of databases
 * missed the former one — so the move goes ahead into it. One with rows of
 * its own is never merged into: nothing in it is overwritten, and the former
 * database is then kept.
 */
async function copyOnce(
  db: InvoiceDB,
  tables: readonly string[],
  from: string,
  rows: DatabaseRows,
): Promise<{ record: MoveRecord | undefined; copiedRows: number }> {
  return db.transaction("rw", tables, async () => {
    const done = await db.kv.get(moveRecordKey(from));
    if (done) return { record: done.value as MoveRecord, copiedRows: 0 };
    for (const table of tables) {
      if ((await db.table(table).count()) > 0) return { record: undefined, copiedRows: 0 };
    }
    const count = rowCount(rows);
    if (count === 0) return { record: undefined, copiedRows: 0 };

    const record: MoveRecord = {
      from,
      movedAt: new Date().toISOString(),
      rows: count,
      fingerprint: fingerprint(rows),
    };
    for (const table of tables) await db.table(table).bulkAdd([...(rows[table] ?? [])]);
    if (fingerprint(await readTables(db, tables)) !== record.fingerprint) {
      throw new Error("the copy does not match what was read");
    }
    await db.kv.put({ key: moveRecordKey(from), value: record });
    return { record, copiedRows: count };
  });
}

/**
 * Rewrites the move record with strict durability, so the copy is on disk
 * before the former database is emptied. Browsers may report a commit before
 * flushing it, and where each database is its own file, the emptying could
 * reach the disk first and a power cut lose both. One small transaction, each
 * time a former database is about to go — after the copy, and on the open
 * that finishes an interrupted move.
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
 * Deletes a database. Blocked by a connection that will not close, the
 * delete stays queued and completes when that connection closes — reported,
 * not waited for. Only ever called on a database with no stores left.
 */
function deleteDatabase(name: string): Promise<"deleted" | "pending"> {
  return new Promise((resolve, reject) => {
    const doomed = new Dexie(name, { addons: [] });
    doomed.on("blocked", () => resolve("pending"));
    doomed.delete().then(() => resolve("deleted"), reject);
  });
}

/**
 * Deletes the former database if — checked where nothing else can write to
 * it — it holds nothing, or exactly the rows that were copied (`copied` is
 * their fingerprint).
 *
 * `IDBFactory.deleteDatabase` cannot be made conditional: queued behind a
 * connection, it deletes whatever that connection wrote before closing. So
 * the check runs in a versionchange transaction on the former database
 * instead. IndexedDB starts one only once every other connection has closed,
 * and nothing else touches the database until it commits: it reads every
 * row, compares, and on a match drops every store; on a mismatch it aborts,
 * leaving the database as it was. The delete comes after, of a database with
 * no stores — an older build that opens it in between finds no table to write
 * to — so the delete destroys nothing.
 *
 * Blocked by a connection that will not close, it answers `pending` at once,
 * so opening the app does not hang on housekeeping. The request stays queued
 * and runs the same check (and delete) when that connection closes — after
 * anything written through it.
 */
async function retireFormer(
  name: string,
  tables: readonly string[],
  copied: string | undefined,
): Promise<OpenReport["former"]> {
  const seen = await look(name);
  if (seen === undefined) return "deleted";
  return new Promise((answer) => {
    let verdict: "emptied" | "differs" | "gone" | undefined;
    const req = Dexie.dependencies.indexedDB.open(name, seen.version + 1);
    req.onblocked = () => answer("pending");
    req.onupgradeneeded = (event) => {
      const tx = req.transaction!;
      const db = req.result;
      // Deleted since it was looked at (another tab finished first). Going
      // on would create it, empty and storeless, at this version — and if
      // this retire's own delete then failed, that database would be left
      // behind: reported "pending", with an older build's saves to it
      // failing for want of tables. A retire never creates what it was
      // asked to remove: it stops here and reports the database gone.
      if (event.oldVersion === 0) {
        verdict = "gone";
        tx.abort();
        return;
      }
      const stores = [...db.objectStoreNames];
      // A table this build does not know (a newer build added it after the
      // copy) is not in the fingerprint, so a match would drop it unread.
      if (stores.some((t) => !tables.includes(t) && t !== DEXIE_META)) {
        verdict = "differs";
        tx.abort();
        return;
      }
      const rows: Record<string, unknown[]> = {};
      const decide = () => {
        if (rowCount(rows) > 0 && fingerprint(rows) !== copied) {
          verdict = "differs";
          tx.abort();
          return;
        }
        for (const store of stores) db.deleteObjectStore(store);
        verdict = "emptied";
      };
      let reading = 0;
      for (const table of tables) {
        rows[table] = [];
        if (!stores.includes(table)) continue;
        reading++;
        const all = tx.objectStore(table).getAll();
        all.onsuccess = () => {
          rows[table] = all.result;
          if (--reading === 0) decide();
        };
      }
      if (reading === 0) decide();
    };
    req.onsuccess = () => {
      req.result.close();
      // Delete only what this check emptied. Opened without an upgrade, the
      // database was already at this version: another tab's retire emptied
      // it and deletes it itself. A second delete queued behind that one
      // would run after it — and destroy the database an older build's tab
      // may have recreated, and saved to, in between.
      if (verdict !== "emptied") return answer("pending");
      deleteDatabase(name).then(answer, (err: unknown) => {
        console.warn(`Emptied the former database "${name}" but could not delete it.`, err);
        answer("pending");
      });
    };
    req.onerror = (event) => {
      event.preventDefault();
      if (verdict === "differs") return answer("kept");
      if (verdict === "gone") return answer("deleted");
      console.warn(`Could not check the former database "${name}"; will retry.`, req.error);
      answer("pending");
    };
  });
}

/**
 * How long opening the app waits on the former database before saying so.
 * A healthy open of it — look, upgrade in place if it is older, read every
 * row — and a healthy retire take milliseconds for one person's data, and
 * seldom more than a few hundred even for thousands of invoices. A longer
 * wait means another connection is in the way, and not always with an event
 * to say so: a request queued behind another tab's pending one just waits.
 * 1.5 s is also the budget for a cold start to a usable Home (`CLAUDE.md` ›
 * Performance); past it, naming the usual cause helps more than "Loading…".
 * An open that is only slow is shown as blocked only until it finishes, and
 * the state moves on to ready the moment it does.
 */
export const BLOCKED_AFTER_MS = 1500;

/** `promise`, calling `late` if it has not settled within `ms`. */
export function sayIfLate<T>(promise: Promise<T>, ms: number, late: () => void): Promise<T> {
  const timer = setTimeout(late, ms);
  return promise.finally(() => clearTimeout(timer));
}

/** `promise`'s result, or `fallback` if it has not settled within `ms` (it goes on regardless). */
function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * Opens `name`; when `from` exists, first moves its rows in.
 *
 * Nothing is lost at any step:
 * 1. If this database already holds a move record from `from`, the move is
 *    done: skip to step 3. The former database is never read again, so one
 *    this build cannot read (a newer build's) or one another tab is holding
 *    does not stand between the user and the data already here.
 * 2. Read the former database (`readFormer`): refuse it if a newer build
 *    wrote it — the app then stops on the error, since nothing was moved
 *    yet — else upgrade it to v4 in place (an aborted upgrade leaves it at
 *    its old version). Then copy, verify and record the move in one
 *    transaction (`copyOnce`). A crash or an error aborts it whole: the new
 *    database holds nothing of it, and the next open starts over.
 * 3. Flush the move record, then retire the former database (`retireFormer`):
 *    check it again where nothing else can write, empty it only if it is
 *    still what was copied, then delete it. A crash anywhere here leaves the
 *    data whole in the new database, and the next open finishes.
 *
 * Nothing here waits on another connection without saying so: reading the
 * former database calls `onBlocked` on Dexie's "blocked" or after
 * `blockedAfterMs`, whichever comes first, and keeps waiting; retiring it
 * answers `pending` after the same time and goes on in the background.
 */
async function openMoving(
  name: string,
  from: string | undefined,
  onBlocked: () => void,
  blockedAfterMs: number,
): Promise<{ db: InvoiceDB; report: OpenReport }> {
  const db = new InvoiceDB(name);
  const tables = tablesOf(db);
  const none = async () => {
    await db.open();
    return { db, report: { copiedRows: 0, former: "none" as const } };
  };
  if (from === undefined) return none();
  const listed = await Dexie.getDatabaseNames();
  if (!listed.includes(from)) return none();

  let record: MoveRecord | undefined;
  let copiedRows = 0;
  if (listed.includes(name)) {
    await db.open();
    record = (await db.kv.get(moveRecordKey(from)))?.value as MoveRecord | undefined;
  }
  if (record === undefined) {
    let blocked = false;
    const sayBlocked = () => {
      if (blocked) return;
      blocked = true;
      onBlocked();
    };
    let rows: DatabaseRows | undefined;
    try {
      rows = await sayIfLate(readFormer(from, sayBlocked), blockedAfterMs, sayBlocked);
    } catch (err) {
      db.close();
      throw new DatabaseMoveError(from, name, err);
    }
    // Listed a moment ago and gone now: another tab moved it.
    if (rows === undefined) return none();
    try {
      await db.open();
      const moved = await copyOnce(db, tables, from, rows);
      record = moved.record;
      copiedRows = moved.copiedRows;
    } catch (err) {
      db.close();
      throw new DatabaseMoveError(from, name, err);
    }
  }

  const retire = (copied: string | undefined) =>
    within(
      retireFormer(from, tables, copied).catch((err: unknown) => {
        console.warn(`Could not check the former database "${from}"; will retry.`, err);
        return "pending" as const;
      }),
      blockedAfterMs,
      "pending" as const,
    );
  // Nothing of the former database is here: it may go only if it holds nothing.
  if (record === undefined) return { db, report: { copiedRows, former: await retire(undefined) } };
  try {
    await flush(db, record);
  } catch (err) {
    // The copy committed and is readable, but is not known to be on disk:
    // the former database stays, and the next open retires it.
    console.warn(`Could not flush the move from "${from}"; keeping it for now.`, err);
    return { db, report: { copiedRows, former: "pending" } };
  }
  return { db, report: { copiedRows, former: await retire(record.fingerprint) } };
}

/**
 * The IndexedDB adapter. It opens its database on first use — every method
 * waits for that — and opening includes the move from a former database, so
 * nothing can read or write the database before the move is settled.
 */
export class DexieAdapter implements StorageAdapter {
  private readonly name: string;
  private readonly movesFrom: string | undefined;
  private readonly onBlocked: () => void;
  private readonly blockedAfterMs: number;
  private opening: Promise<{ db: InvoiceDB; report: OpenReport }> | undefined;

  /**
   * With no name: the app's own database, `"inevoice"`, into which the
   * database of the builds before the rename is moved. With a name (tests):
   * that database, moving `options.movesFrom` into it if given.
   *
   * `options.onBlocked` is called, once, while the move waits for another
   * connection to the former database (an older build's tab that does not
   * let go, or another tab's request queued ahead): on IndexedDB's "blocked",
   * or when reading it has not finished after `options.blockedAfterMs`
   * (1.5 s — see `BLOCKED_AFTER_MS`; tests shorten it). The open goes on.
   */
  constructor(
    name?: string,
    options: { movesFrom?: string; onBlocked?: () => void; blockedAfterMs?: number } = {},
  ) {
    this.name = name ?? DATABASE_NAME;
    this.movesFrom = name === undefined ? FORMER_DATABASE_NAME : options.movesFrom;
    this.onBlocked = options.onBlocked ?? (() => {});
    this.blockedAfterMs = options.blockedAfterMs ?? BLOCKED_AFTER_MS;
  }

  /**
   * Opens the database, moving the former one in first. Idempotent: every
   * caller gets the same open. Rejects with `DatabaseMoveError` when the move
   * cannot finish — nothing was deleted, and the next call tries again — and
   * with Dexie's error when the database cannot be opened.
   */
  async open(): Promise<OpenReport> {
    return (await this.opened()).report;
  }

  private opened() {
    this.opening ??= openMoving(
      this.name,
      this.movesFrom,
      this.onBlocked,
      this.blockedAfterMs,
    ).catch((err: unknown) => {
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
      // Move records stay: without one, a former database still on disk
      // would be copied in again (into the emptied database) or kept for good.
      db.kv.filter((row) => !row.key.startsWith(MOVE_RECORD_PREFIX)).delete(),
    ]);
  }
}

/**
 * Q0's move on its own, for the v3 adapter (`v3/indexeddb.ts`), which opens
 * the same database and keeps this move ahead of its migration: with no
 * name, the app's database and the pre-rename one, as `DexieAdapter` takes
 * them; with a name, `options.movesFrom` if given. The move is exactly
 * `DexieAdapter.open`'s — the database is opened at v4 for it (Dexie opens a
 * later version's database as it is, changing nothing) — and the connection
 * is closed after, so the v3 adapter's own open can upgrade it.
 */
export async function moveFormerDatabase(
  name: string | undefined,
  options: { movesFrom?: string; onBlocked?: () => void; blockedAfterMs?: number } = {},
): Promise<{ name: string; report: OpenReport | undefined }> {
  const target = name ?? DATABASE_NAME;
  const from = name === undefined ? FORMER_DATABASE_NAME : options.movesFrom;
  if (from === undefined) return { name: target, report: undefined };
  const { db, report } = await openMoving(
    target,
    from,
    options.onBlocked ?? (() => {}),
    options.blockedAfterMs ?? BLOCKED_AFTER_MS,
  );
  db.close();
  return { name: target, report };
}
