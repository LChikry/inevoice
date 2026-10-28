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
import { InvoiceDB } from "../dexie";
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
import { hashAssetWrites, namesAsset, planChangeset, type Plan, type Stored } from "./rules";

/**
 * The v3 tables' stores in the IndexedDB database.
 *
 * Prefixed, because until a later task drops them the v2 tables live in the
 * same database — `clients` is already taken — and IndexedDB cannot rename a
 * store, so whatever name the v3 tables get now is theirs for good. One
 * prefix for all of them reads plainly in DevTools: `v3_*` is the model the
 * app is moving to, the rest is v2.
 *
 * Indexes, and why each exists:
 * - documents by `buyer.clientId`, `status` and `issueDate`: Home and the
 *   register list by client, by status and by date. A document with no buyer
 *   or no client id is in no `buyer.clientId` entry (IndexedDB indexes only
 *   records whose key path resolves), so "Unregistered" is a scan.
 * - documents **unique** by `[businessId+series+fiscalYear+sequence]` and by
 *   `[businessId+number]`: the database itself refuses a second issued
 *   document with a taken sequence or number, whatever writes it. A draft has
 *   neither key, so it is in neither index and never collides.
 * - payments by `documentId`; operations by document in clock order —
 *   `[documentId+hlc.ms+hlc.counter+deviceId+id]` sorts exactly as
 *   `compareOperations` does (IndexedDB compares strings by code unit, as
 *   `compareText` does), so a range read needs no sort.
 */
export const STORES = {
  businesses: "v3_businesses",
  clients: "v3_clients",
  documents: "v3_documents",
  payments: "v3_payments",
  issuedRecords: "v3_issuedRecords",
  operations: "v3_operations",
  assets: "v3_assets",
} as const satisfies Record<Table, string>;

/** Asset bytes, apart from their metadata so that no read of `v3_assets` loads a PDF. */
export const BYTES_STORE = "v3_assetBytes";
/** This database's own facts: the device id, the migration's record. */
export const META_STORE = "v3_meta";

/** The Dexie version that adds the v3 tables. Versions 1–4 are v2's. */
export const V3_VERSION = 5;

const DEVICE_KEY = "deviceId";

/** Every v3 store: what a changeset's transaction spans. */
export const V3_STORES: readonly string[] = [...Object.values(STORES), BYTES_STORE, META_STORE];

const OPERATION_ORDER = "[documentId+hlc.ms+hlc.counter+deviceId+id]";
const SEQUENCE_KEY = "[businessId+series+fiscalYear+sequence]";
const NUMBER_KEY = "[businessId+number]";

/**
 * The database, unopened: the v2 database's versions 1–4 (`InvoiceDB`, with
 * their upgrades), then the v3 tables beside the v2 ones. Reached by store
 * name (`STORES`) rather than through typed table properties.
 */
export function libraryDB(name: string): Dexie {
  const db: Dexie = new InvoiceDB(name);
  declareV3Version(db);
  return db;
}

function declareV3Version(db: Dexie): void {
  db.version(V3_VERSION).stores({
    [STORES.businesses]: "id",
    [STORES.clients]: "id",
    [STORES.documents]: `id, buyer.clientId, status, issueDate, &${SEQUENCE_KEY}, &${NUMBER_KEY}`,
    [STORES.payments]: "id, documentId",
    [STORES.issuedRecords]: "document.id",
    [STORES.operations]: `id, ${OPERATION_ORDER}`,
    [STORES.assets]: "hash",
    [BYTES_STORE]: "hash",
    [META_STORE]: "key",
  });
}

/** What the rules read, through `db` — inside the transaction `apply` opened. */
export function storedIn(db: Dexie): Stored {
  return {
    get: (table, id) => db.table(STORES[table]).get(id),
    paymentsOf: (documentId) =>
      db.table(STORES.payments).where("documentId").equals(documentId).toArray() as Promise<Payment[]>,
    issuedWith: async (key) => {
      const docs = db.table<Document, string>(STORES.documents);
      const found =
        key.key === "number"
          ? await docs.where(NUMBER_KEY).equals([key.businessId, key.number]).first()
          : await docs
              .where(SEQUENCE_KEY)
              .equals([key.businessId, key.series, key.fiscalYear, key.sequence])
              .first();
      return found?.id;
    },
    assetUsers: async (hash) => {
      // A scan: deleting an asset is garbage collection, rare and never on
      // the editing path, so it does not earn an index of every annex.
      const users: Array<{ table: Table; id: string }> = [];
      await db.table(STORES.documents).each((doc: Document) => {
        if (namesAsset("documents", doc, hash)) users.push({ table: "documents", id: doc.id });
      });
      await db.table(STORES.issuedRecords).each((record: { document: { id: string } }) => {
        if (namesAsset("issuedRecords", record, hash)) {
          users.push({ table: "issuedRecords", id: record.document.id });
        }
      });
      return users;
    },
  };
}

/** Writes a plan through `db`, inside the caller's transaction. */
export async function writePlan(db: Dexie, plan: Plan): Promise<void> {
  const byTable = new Map<Table, unknown[]>();
  for (const { table, value } of plan.puts) {
    const list = byTable.get(table) ?? [];
    list.push(value);
    byTable.set(table, list);
  }
  for (const [table, values] of byTable) await db.table(STORES[table]).bulkPut(values);
  if (plan.bytes.length > 0) await db.table(BYTES_STORE).bulkPut(plan.bytes);
  const deleted = plan.deletes.map((d) => d.id);
  if (deleted.length > 0) {
    await db.table(STORES.assets).bulkDelete(deleted);
    await db.table(BYTES_STORE).bulkDelete(deleted);
  }
}

/**
 * The IndexedDB adapter. It opens its database on first use — every method
 * waits for that — and keeps the whole contract with the rules every adapter
 * shares (`planChangeset`): a changeset is planned and written inside one
 * readwrite transaction over every v3 store, so its reads and writes are one
 * consistent step that IndexedDB never interleaves with another changeset's,
 * and anything that fails inside it — a rule, a write, the unique index —
 * aborts it whole.
 */
export class IndexedDbStorage implements StoragePort {
  private readonly name: string;
  private opening: Promise<Dexie> | undefined;
  private device: Id | undefined;
  private seq = 0;
  private readonly feed = new ChangeFeed();
  private closed = false;

  constructor(name: string) {
    this.name = name;
  }

  private db(): Promise<Dexie> {
    if (this.closed) return Promise.reject(new Error("This storage is closed"));
    this.opening ??= this.open().catch((err: unknown) => {
      this.opening = undefined; // a later call tries again
      throw err;
    });
    return this.opening;
  }

  private async open(): Promise<Dexie> {
    const db = libraryDB(this.name);
    await db.open();
    try {
      this.device = await ensureDeviceId(db);
    } catch (err) {
      db.close();
      throw err;
    }
    return db;
  }

  async apply(changeset: Changeset): Promise<Commit> {
    const db = await this.db();
    // Before the transaction: awaiting Web Crypto inside one would let it commit.
    const hashes = await hashAssetWrites(changeset);
    const changes = await db.transaction("rw", V3_STORES, async () => {
      const plan = await planChangeset(changeset, storedIn(db), hashes);
      await writePlan(db, plan);
      return plan.changes;
    });
    // IndexedDB completes readwrite transactions over the same stores in the
    // order they committed, and each one's promise resolves on its completion,
    // so numbering here numbers commits in commit order.
    const commit: Commit = { seq: ++this.seq, changes };
    this.feed.emit(commit);
    return structuredClone(commit);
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
      .between([businessId, series, fiscalYear, Dexie.minKey], [businessId, series, fiscalYear, Dexie.maxKey])
      .toArray()) as IssuedDocument[];
  }

  async listPayments(documentId: Id, options: { includeDeleted?: boolean } = {}): Promise<Payment[]> {
    const db = await this.db();
    const payments = await db.table<Payment>(STORES.payments).where("documentId").equals(documentId).toArray();
    return payments
      .filter((p) => options.includeDeleted || p.deletedAt === undefined)
      .sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id));
  }

  async listOperations(documentId: Id, range: OperationRange = {}): Promise<Operation[]> {
    const db = await this.db();
    if (range.limit !== undefined && range.limit <= 0) return [];
    // `[documentId, ms, counter]` sorts before every operation at that clock
    // (a key that is a prefix of another sorts first), so it is the start of
    // `from` included and the end of `to` excluded.
    const lower = range.from ? [documentId, range.from.ms, range.from.counter] : [documentId];
    const upper = range.to ? [documentId, range.to.ms, range.to.counter] : [documentId, Dexie.maxKey];
    let found = db.table<Operation>(STORES.operations).where(OPERATION_ORDER).between(lower, upper, true, false);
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
    return db.transaction("r", [STORES.assets, BYTES_STORE], async () => {
      const asset = (await db.table(STORES.assets).get(hash)) as Asset | undefined;
      const row = (await db.table(BYTES_STORE).get(hash)) as { bytes: Blob } | undefined;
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
    void this.opening?.then((db) => db.close(), () => undefined);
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

/**
 * This device's id, made once and kept in the database. In one readwrite
 * transaction, so two tabs opening a fresh database at once agree on one id.
 */
export async function ensureDeviceId(db: Dexie): Promise<Id> {
  return db.transaction("rw", META_STORE, async () => {
    const meta = db.table<{ key: string; value: unknown }, string>(META_STORE);
    const row = await meta.get(DEVICE_KEY);
    if (typeof row?.value === "string") return row.value;
    const id = crypto.randomUUID();
    await meta.put({ key: DEVICE_KEY, value: id });
    return id;
  });
}
