import Dexie, { type Table as DexieTable, type Transaction } from "dexie";
import type { Document, Id, Payment } from "@inevoice/core/v3";
import { InvoiceDB } from "../dexie";
import type { Table } from "./port";
import { namesAsset, type Plan, type Stored } from "./rules";

/**
 * The v3 tables in IndexedDB: their stores and indexes, and the reads and
 * writes the rules and the migration make inside a transaction. Shared by
 * the adapter (`indexeddb.ts`) and the migration (`migrate.ts`).
 */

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

export const OPERATION_ORDER = "[documentId+hlc.ms+hlc.counter+deviceId+id]";
export const SEQUENCE_KEY = "[businessId+series+fiscalYear+sequence]";
export const NUMBER_KEY = "[businessId+number]";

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

/**
 * Where reads and writes go. Inside a transaction, always the transaction
 * itself (the callback's `tx`), never the database: Dexie finds the current
 * transaction of a call on `db.table(…)` by following it across `await`s,
 * and gives up after 100 microtask hops with no Dexie promise among them
 * (its `ZONE_ECHO_LIMIT`). The rules check a client, a business or a
 * payment without reading anything, so a changeset with more than a hundred
 * of them in a row — the migration writes all of a library's payments in a
 * row — sent the next read outside the transaction, which then had nothing
 * left to do, committed, and was reported as `PrematureCommitError`. Found
 * while measuring the migration; the contract suite has the case. A table
 * taken from the transaction (`tx.table`) is bound to it, whatever was
 * awaited. Typed as the transaction, so passing the database instead does
 * not compile.
 */
export type Scope = Transaction;

/** What the rules read, through `scope` — the transaction `apply` opened. */
export function storedIn(db: Scope): Stored {
  return {
    get: (table, id) => db.table(STORES[table]).get(id),
    paymentsOf: (documentId) =>
      db.table(STORES.payments).where("documentId").equals(documentId).toArray() as Promise<
        Payment[]
      >,
    issuedWith: async (key) => {
      const docs = db.table(STORES.documents) as DexieTable<Document, string>;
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

/** Writes a plan through `db` — the caller's transaction. */
export async function writePlan(db: Scope, plan: Plan): Promise<void> {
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
 * This device's id, made once and kept in the database. In one readwrite
 * transaction, so two tabs opening a fresh database at once agree on one id.
 */
export async function ensureDeviceId(db: Dexie): Promise<Id> {
  return db.transaction("rw", META_STORE, async (tx) => {
    const meta = tx.table(META_STORE) as DexieTable<{ key: string; value: unknown }, string>;
    const row = await meta.get(DEVICE_KEY);
    if (typeof row?.value === "string") return row.value;
    const id = crypto.randomUUID();
    await meta.put({ key: DEVICE_KEY, value: id });
    return id;
  });
}
