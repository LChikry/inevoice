import {
  compareHlc,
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
import { ChangeFeed } from "./feed";
import {
  TABLES,
  UnreadableRecord,
  type Changeset,
  type Commit,
  type DocumentQuery,
  type OperationRange,
  type StoragePort,
  type Table,
  type Tables,
} from "./port";
import {
  ASSET_NAMING_TABLES,
  hashAssetWrites,
  namesAsset,
  planChangeset,
  uniqueKeys,
  uniqueKeyString,
  type Plan,
  type Stored,
} from "./rules";
import { byText, documentMatches, inRange } from "./queries";

/**
 * The in-memory adapter: tests, and anywhere with no database. It keeps the
 * whole contract — the rules are `planChangeset`'s, shared with every other
 * adapter — and stands for a transaction the way a database would:
 *
 * - **One changeset at a time, in call order.** `apply` queues behind the one
 *   called before it — hashing its assets included — so the rules of one
 *   changeset never read a state another is half-way through (the second of
 *   two concurrent issues of one number sees the first), and changesets
 *   commit in the order they were applied.
 * - **All or nothing.** The rules read only; the plan they return is applied
 *   in one synchronous step, which nothing can interrupt.
 * - **Copies in and out.** Stored records are the rules' parsed copies; reads
 *   return clones. A caller's object is never the stored one.
 */
export class MemoryStorage implements StoragePort {
  private readonly store = new MemoryTables();
  private queue: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private readonly feed = new ChangeFeed();
  private closed = false;
  private readonly device: Id;

  constructor(options: { deviceId?: Id } = {}) {
    this.device = options.deviceId ?? crypto.randomUUID();
  }

  async apply(changeset: Changeset): Promise<Commit> {
    this.ensureOpen();
    // In line from the call on, hashing included: a changeset with assets to
    // hash must not be overtaken by a later one with none (see
    // `StoragePort.apply`'s ordering).
    const run = this.queue.then(async () => {
      this.ensureOpen();
      const hashes = await hashAssetWrites(changeset);
      const plan = await planChangeset(changeset, this.stored(), hashes);
      this.store.commit(plan);
      const commit: Commit = { seq: ++this.seq, changes: plan.changes };
      this.feed.emit(commit);
      return structuredClone(commit);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** What the rules read: the committed state, which no other changeset changes meanwhile. */
  private stored(): Stored {
    return {
      get: async (table, id) => this.table(table).get(id),
      paymentsOf: async (documentId) =>
        this.values<Payment>("payments").filter((p) => p.documentId === documentId),
      issuedWith: async (key) => this.store.unique.get(uniqueKeyString(key)),
      assetUsers: async (hash) => {
        const users: Array<{ table: Table; id: string }> = [];
        for (const table of ASSET_NAMING_TABLES) {
          for (const [id, record] of this.table(table)) {
            if (namesAsset(table, record, hash)) users.push({ table, id });
          }
        }
        return users;
      },
    };
  }

  async get<T extends Table>(table: T, id: string): Promise<Tables[T] | undefined> {
    this.ensureOpen();
    const raw = this.table(table).get(id);
    if (raw === undefined) return undefined;
    if (table === "issuedRecords") {
      const parsed = parseIssuedRecord(raw);
      if (!parsed.ok) throw new UnreadableRecord(table, id, parsed.error);
      return parsed.record as Tables[T];
    }
    return structuredClone(raw) as Tables[T];
  }

  async listBusinesses(options: { includeDeleted?: boolean } = {}): Promise<Business[]> {
    return this.live<Business>("businesses", options.includeDeleted);
  }

  async listClients(options: { includeDeleted?: boolean } = {}): Promise<Client[]> {
    return this.live<Client>("clients", options.includeDeleted);
  }

  async listDesigns(options: { includeDeleted?: boolean } = {}): Promise<DesignRecord[]> {
    return this.live<DesignRecord>("designs", options.includeDeleted);
  }

  async listDocuments(query: DocumentQuery = {}): Promise<Document[]> {
    this.ensureOpen();
    return this.values<Document>("documents")
      .filter((d) => documentMatches(d, query))
      .sort((a, b) => byText(a.issueDate, b.issueDate) || byText(a.id, b.id))
      .map((d) => structuredClone(d));
  }

  async listIssued(businessId: Id, series: Id, fiscalYear: number): Promise<IssuedDocument[]> {
    this.ensureOpen();
    return this.values<Document>("documents")
      .filter(
        (d): d is IssuedDocument =>
          d.status === "issued" &&
          d.businessId === businessId &&
          d.series === series &&
          d.fiscalYear === fiscalYear,
      )
      .sort((a, b) => a.sequence - b.sequence)
      .map((d) => structuredClone(d));
  }

  async listPayments(
    documentId?: Id,
    options: { includeDeleted?: boolean } = {},
  ): Promise<Payment[]> {
    this.ensureOpen();
    return this.values<Payment>("payments")
      .filter(
        (p) =>
          (documentId === undefined || p.documentId === documentId) &&
          (options.includeDeleted || p.deletedAt === undefined),
      )
      .sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id))
      .map((p) => structuredClone(p));
  }

  async listOperations(documentId: Id, range: OperationRange = {}): Promise<Operation[]> {
    this.ensureOpen();
    const ops = this.values<Operation>("operations")
      .filter((o) => o.documentId === documentId && inRange(o.hlc, range, compareHlc))
      .sort(compareOperations);
    return (range.limit === undefined ? ops : ops.slice(0, Math.max(0, range.limit))).map((o) =>
      structuredClone(o),
    );
  }

  async hasAsset(hash: AssetHash): Promise<boolean> {
    this.ensureOpen();
    return this.table("assets").has(hash);
  }

  async putAsset(asset: Asset, bytes: Blob): Promise<void> {
    await this.apply({ writes: [{ op: "put", table: "assets", record: asset, bytes }] });
  }

  async getAsset(hash: AssetHash): Promise<{ asset: Asset; bytes: Blob } | undefined> {
    this.ensureOpen();
    const asset = this.table("assets").get(hash) as Asset | undefined;
    const bytes = this.store.bytes.get(hash);
    return asset && bytes ? { asset: structuredClone(asset), bytes } : undefined;
  }

  async deviceId(): Promise<Id> {
    this.ensureOpen();
    return this.device;
  }

  subscribe(listener: (commit: Commit) => void): () => void {
    return this.feed.subscribe(listener);
  }

  close(): void {
    this.closed = true;
  }

  private ensureOpen(): void {
    if (this.closed) throw new Error("This storage is closed");
  }

  private table(table: Table): Map<string, unknown> {
    return this.store.table(table);
  }

  private values<T>(table: Table): T[] {
    return [...this.table(table).values()] as T[];
  }

  private live<T extends { id: string; deletedAt?: string }>(
    table: Table,
    includeDeleted = false,
  ): T[] {
    this.ensureOpen();
    return this.values<T>(table)
      .filter((r) => includeDeleted || r.deletedAt === undefined)
      .sort((a, b) => byText(a.id, b.id))
      .map((r) => structuredClone(r));
  }
}

/**
 * The memory adapter's storage: its tables, the asset bytes, and the unique
 * indexes on issued documents — number, and sequence in series and fiscal
 * year — as its own structure, key → document id. `commit` applies a plan
 * in one synchronous step, or nothing: it checks those indexes first, as
 * IndexedDB's unique indexes do, so not even a plan the rules got wrong can
 * store a second document with a taken number. (The rules check uniqueness
 * too, to say which document conflicts; through the port this check is
 * never reached, which is why it has a test of its own.)
 */
export class MemoryTables {
  private readonly tables = new Map<Table, Map<string, unknown>>(TABLES.map((t) => [t, new Map()]));
  readonly bytes = new Map<AssetHash, Blob>();
  readonly unique = new Map<string, Id>();

  table(table: Table): Map<string, unknown> {
    const map = this.tables.get(table);
    if (map === undefined) throw new Error(`No table called "${String(table)}"`);
    return map;
  }

  commit(plan: Plan): void {
    const unique = new Map(this.unique);
    for (const { table, id, value } of plan.puts) {
      if (table !== "documents") continue;
      const doc = value as Document;
      if (doc.status !== "issued") continue;
      for (const key of uniqueKeys(doc).map(uniqueKeyString)) {
        const holder = unique.get(key);
        if (holder !== undefined && holder !== id) {
          throw new Error(
            `Unique index: ${key} is document ${holder}'s; not storing document ${id}`,
          );
        }
        unique.set(key, id);
      }
    }
    for (const { table, id, value } of plan.puts) this.table(table).set(id, value);
    for (const { hash, bytes } of plan.bytes) this.bytes.set(hash, bytes);
    for (const { table, id } of plan.deletes) {
      this.table(table).delete(id);
      this.bytes.delete(id);
    }
    for (const [key, id] of unique) this.unique.set(key, id);
  }
}
