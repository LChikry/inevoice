import Dexie from "dexie";
import {
  compareOperations,
  parseIssuedRecord,
  type Asset,
  type AssetHash,
  type Business,
  type Client,
  type Document,
  type Id,
  type IssuedDocument,
  type Operation,
  type Payment,
} from "@inevoice/core/v3";
import { moveFormerDatabase, type OpenReport } from "../dexie";
import {
  BYTES_STORE,
  ensureDeviceId,
  libraryDB,
  OPERATION_ORDER,
  SEQUENCE_KEY,
  STORES,
  storedIn,
  V3_STORES,
  writePlan,
} from "./database";
import { ChangeFeed } from "./feed";
import { migrateV2, type MigrationOutcome } from "./migrate";
import {
  UnreadableRecord,
  type Changeset,
  type Commit,
  type DocumentQuery,
  type OperationRange,
  type StoragePort,
  type Table,
  type Tables,
} from "./port";
import { byText, documentMatches } from "./queries";
import { hashAssetWrites, planChangeset } from "./rules";

/**
 * How long opening waits on this database's upgrade before saying it is
 * blocked: 1.5 s, the budget for a cold start to a usable Home, past which
 * naming the usual cause (another tab) helps more than "Loading…". The
 * move's deadline in `dexie.ts` is the same for the same reason; it is not
 * imported from there so that the v2 module, which the app's bundle holds,
 * stays exactly as it is until M4.
 */
const BLOCKED_AFTER_MS = 1500;

/** `promise`, calling `late` if it has not settled within `ms`. */
function sayIfLate<T>(promise: Promise<T>, ms: number, late: () => void): Promise<T> {
  const timer = setTimeout(late, ms);
  return promise.finally(() => clearTimeout(timer));
}

export interface OpenOptions {
  movesFrom?: string;
  onBlocked?: () => void;
  blockedAfterMs?: number;
  timeZone?: string;
}

/** What opening the database did before anything could read or write it. */
export interface OpenResult {
  /** Q0's move from the pre-rename database, when this adapter moves one (see the constructor). */
  moved: OpenReport | undefined;
  /** The conversion of the v2 tables into v3 records. */
  migration: MigrationOutcome;
}

/**
 * The IndexedDB adapter. It opens its database on first use — every method
 * waits for that — and keeps the whole contract with the rules every adapter
 * shares (`planChangeset`): a changeset is planned and written inside one
 * readwrite transaction over every v3 store, so its reads and writes are one
 * consistent step that IndexedDB never interleaves with another changeset's,
 * and anything that fails inside it — a rule, a write, the unique index —
 * aborts it whole.
 *
 * Opening settles everything an older build left before anything reads or
 * writes, in this order: Q0's move of the pre-rename database into this one
 * (README invariant 19), unchanged; the upgrade of this database through
 * every v2 version to the v3 one, which adds the v3 tables beside the v2
 * ones; this device's id; and the migration of the v2 rows (`migrateV2`).
 * A failure at any step leaves the data as the step's own guarantees say,
 * rejects the open, and the next call tries again from the start.
 */
export class IndexedDbStorage implements StoragePort {
  private readonly name: string | undefined;
  private readonly options: OpenOptions;
  private opening: Promise<{ db: Dexie; result: OpenResult }> | undefined;
  private device: Id | undefined;
  private seq = 0;
  /** The changesets applied, one after the other, in call order. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly feed = new ChangeFeed();
  private closed = false;

  /**
   * With no name: the app's database, `"inevoice"`, after moving into it the
   * database of the builds from before the rename — as `DexieAdapter` does.
   * With a name (tests): that database, moving `options.movesFrom` into it
   * first if given. `onBlocked` is called, once, while opening waits for
   * another connection — the move's, as `DexieAdapter` reports it, or this
   * database's upgrade to the v3 tables — on IndexedDB's "blocked" or after
   * `blockedAfterMs` (1.5 s; tests shorten it). The open goes on.
   * `timeZone` is the migration's, for the day a converted payment is dated
   * in: this device's unless given (tests fix one).
   */
  constructor(name?: string, options: OpenOptions = {}) {
    this.name = name;
    this.options = options;
  }

  /**
   * Opens the database — the move, the upgrade, the migration — once: every
   * caller gets the same open. Rejects with the move's `DatabaseMoveError`
   * or the migration's `MigrationError` (nothing changed, the next call
   * tries again), or with Dexie's error when the database cannot be opened.
   */
  async open(): Promise<OpenResult> {
    return (await this.opened()).result;
  }

  private opened(): Promise<{ db: Dexie; result: OpenResult }> {
    if (this.closed) return Promise.reject(new Error("This storage is closed"));
    this.opening ??= this.openAll().catch((err: unknown) => {
      this.opening = undefined; // a later call tries again
      throw err;
    });
    return this.opening;
  }

  private async db(): Promise<Dexie> {
    return (await this.opened()).db;
  }

  private async openAll(): Promise<{ db: Dexie; result: OpenResult }> {
    // Once per open, whichever step waits: the move, or this database's own
    // upgrade to the v3 tables, which waits for every other connection to it
    // to close — a tab of today's build, say, that does not let go.
    let blocked = false;
    const sayBlocked = () => {
      if (blocked) return;
      blocked = true;
      this.options.onBlocked?.();
    };
    const { name, report: moved } = await moveFormerDatabase(this.name, {
      ...this.options,
      onBlocked: sayBlocked,
    });
    const db = libraryDB(name);
    // On IndexedDB's "blocked", or once the open has taken longer than a
    // healthy one does: an open queued behind another tab's blocked upgrade
    // gets no event of its own. Either way the open goes on, and finishes
    // by itself when the other connection closes.
    db.on("blocked", sayBlocked);
    await sayIfLate(db.open(), this.options.blockedAfterMs ?? BLOCKED_AFTER_MS, sayBlocked);
    try {
      const device = await ensureDeviceId(db);
      const migration = await migrateV2(db, device, this.options.timeZone);
      this.device = device;
      return { db, result: { moved, migration } };
    } catch (err) {
      db.close();
      throw err;
    }
  }

  async apply(changeset: Changeset): Promise<Commit> {
    // In line from the call on. Hashing has to happen before the transaction
    // opens — awaiting Web Crypto inside one lets it commit — and it takes
    // time, so without the line a later changeset with nothing to hash would
    // open its transaction, and commit, first. One at a time is also what
    // numbers commits, and tells the feed, in commit order.
    const run = this.queue.then(async () => {
      const db = await this.db();
      const hashes = await hashAssetWrites(changeset);
      const changes = await db.transaction("rw", V3_STORES, async (tx) => {
        const plan = await planChangeset(changeset, storedIn(tx), hashes);
        await writePlan(tx, plan);
        return plan.changes;
      });
      const commit: Commit = { seq: ++this.seq, changes };
      this.feed.emit(commit);
      return structuredClone(commit);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async get<T extends Table>(table: T, id: string): Promise<Tables[T] | undefined> {
    const db = await this.db();
    const raw: unknown = await db.table(STORES[table]).get(id);
    if (raw === undefined) return undefined;
    if (table === "issuedRecords") {
      const parsed = parseIssuedRecord(raw);
      if (!parsed.ok) throw new UnreadableRecord(table, id, parsed.error);
      return parsed.record as Tables[T];
    }
    return raw as Tables[T];
  }

  async listBusinesses(options: { includeDeleted?: boolean } = {}): Promise<Business[]> {
    return this.live<Business>(STORES.businesses, options.includeDeleted);
  }

  async listClients(options: { includeDeleted?: boolean } = {}): Promise<Client[]> {
    return this.live<Client>(STORES.clients, options.includeDeleted);
  }

  async listDocuments(query: DocumentQuery = {}): Promise<Document[]> {
    const db = await this.db();
    const docs = db.table<Document, string>(STORES.documents);
    // Narrowed by the most selective index the query names; every filter is
    // then applied by `documentMatches`, so the index changes no answer.
    const { from, to } = query.issueDate ?? {};
    const candidates =
      typeof query.clientId === "string"
        ? await docs.where("buyer.clientId").equals(query.clientId).toArray()
        : from !== undefined || to !== undefined
          ? await docs
              .where("issueDate")
              .between(from ?? Dexie.minKey, to ?? Dexie.maxKey, true, true)
              .toArray()
          : query.status !== undefined
            ? await docs.where("status").equals(query.status).toArray()
            : await docs.toArray();
    return candidates
      .filter((d) => documentMatches(d, query))
      .sort((a, b) => byText(a.issueDate, b.issueDate) || byText(a.id, b.id));
  }

  async listIssued(businessId: Id, series: Id, fiscalYear: number): Promise<IssuedDocument[]> {
    const db = await this.db();
    return (await db
      .table<Document>(STORES.documents)
      .where(SEQUENCE_KEY)
      .between(
        [businessId, series, fiscalYear, Dexie.minKey],
        [businessId, series, fiscalYear, Dexie.maxKey],
      )
      .toArray()) as IssuedDocument[];
  }

  async listPayments(
    documentId: Id,
    options: { includeDeleted?: boolean } = {},
  ): Promise<Payment[]> {
    const db = await this.db();
    const payments = await db
      .table<Payment>(STORES.payments)
      .where("documentId")
      .equals(documentId)
      .toArray();
    return payments
      .filter((p) => options.includeDeleted || p.deletedAt === undefined)
      .sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id));
  }

  async listOperations(documentId: Id, range: OperationRange = {}): Promise<Operation[]> {
    const db = await this.db();
    if (range.limit !== undefined && range.limit <= 0) return [];
    // `[documentId, ms, counter]` sorts before every operation at that clock
    // (a key that is a prefix of another sorts first), so it is the start of
    // `from` included and the end of `to` excluded — whichever way the bound
    // itself is counted, since no operation's key is only that prefix.
    const lower = range.from ? [documentId, range.from.ms, range.from.counter] : [documentId];
    const upper = range.to
      ? [documentId, range.to.ms, range.to.counter]
      : [documentId, Dexie.maxKey];
    let found = db
      .table<Operation>(STORES.operations)
      .where(OPERATION_ORDER)
      .between(lower, upper, true, false);
    if (range.limit !== undefined) found = found.limit(range.limit);
    const ops = await found.toArray();
    // Already in this order; sorting again costs little and makes the order
    // the model's function rather than an index's promise.
    return ops.sort(compareOperations);
  }

  async hasAsset(hash: AssetHash): Promise<boolean> {
    const db = await this.db();
    return (await db.table(STORES.assets).where("hash").equals(hash).count()) > 0;
  }

  async putAsset(asset: Asset, bytes: Blob): Promise<void> {
    await this.apply({ writes: [{ op: "put", table: "assets", record: asset, bytes }] });
  }

  async getAsset(hash: AssetHash): Promise<{ asset: Asset; bytes: Blob } | undefined> {
    const db = await this.db();
    return db.transaction("r", [STORES.assets, BYTES_STORE], async (tx) => {
      const asset = (await tx.table(STORES.assets).get(hash)) as Asset | undefined;
      const row = (await tx.table(BYTES_STORE).get(hash)) as { bytes: Blob } | undefined;
      return asset && row ? { asset, bytes: row.bytes } : undefined;
    });
  }

  async deviceId(): Promise<Id> {
    await this.db();
    return this.device!;
  }

  subscribe(listener: (commit: Commit) => void): () => void {
    return this.feed.subscribe(listener);
  }

  close(): void {
    this.closed = true;
    void this.opening?.then(
      ({ db }) => db.close(),
      () => undefined,
    );
  }

  private async live<T extends { id: string; deletedAt?: string }>(
    store: string,
    includeDeleted = false,
  ): Promise<T[]> {
    const db = await this.db();
    // Primary-key order, which is id order by code unit.
    const rows = await db.table<T>(store).toArray();
    return rows.filter((r) => includeDeleted || r.deletedAt === undefined);
  }
}
