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
} from "@inevoice/core";
import type { DesignRecord } from "@inevoice/document/design";
import {
  ALL_STORES,
  BYTES_STORE,
  ensureDeviceId,
  libraryDB,
  OPERATION_ORDER,
  SEQUENCE_KEY,
  STORES,
  storedIn,
  writePlan,
} from "./database";
import { ChangeFeed } from "./feed";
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
 * The IndexedDB adapter. It opens its database on first use — every method
 * waits for that — and keeps the whole contract with the rules every adapter
 * shares (`planChangeset`): a changeset is planned and written inside one
 * readwrite transaction over every store, so its reads and writes are one
 * consistent step that IndexedDB never interleaves with another changeset's,
 * and anything that fails inside it — a rule, a write, the unique index —
 * aborts it whole.
 */
export class IndexedDbStorage implements StoragePort {
  private readonly name: string;
  private opening: Promise<Dexie> | undefined;
  private device: Id | undefined;
  private seq = 0;
  /** The changesets applied, one after the other, in call order. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly feed = new ChangeFeed();
  private closed = false;

  /**
   * The database to keep the library in. No default on purpose: the app
   * names its own (`"inevoice"`), and tests a fresh one each.
   */
  constructor(name: string) {
    this.name = name;
  }

  /**
   * Opens the database once: every caller gets the same open. Rejects with
   * Dexie's error when it cannot be opened, and the next call tries again.
   */
  async open(): Promise<void> {
    await this.db();
  }

  private db(): Promise<Dexie> {
    if (this.closed) return Promise.reject(new Error("This storage is closed"));
    this.opening ??= this.openOnce().catch((err: unknown) => {
      this.opening = undefined; // a later call tries again
      throw err;
    });
    return this.opening;
  }

  private async openOnce(): Promise<Dexie> {
    const db = libraryDB(this.name);
    await db.open();
    try {
      this.device = await ensureDeviceId(db);
      return db;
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
      const changes = await db.transaction("rw", ALL_STORES, async (tx) => {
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

  async listDesigns(options: { includeDeleted?: boolean } = {}): Promise<DesignRecord[]> {
    return this.live<DesignRecord>(STORES.designs, options.includeDeleted);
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
    documentId?: Id,
    options: { includeDeleted?: boolean } = {},
  ): Promise<Payment[]> {
    const db = await this.db();
    const table = db.table<Payment>(STORES.payments);
    const payments = await (documentId === undefined
      ? table.toArray()
      : table.where("documentId").equals(documentId).toArray());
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
      (db) => db.close(),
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
