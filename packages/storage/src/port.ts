import type {
  Asset,
  AssetHash,
  Business,
  Client,
  ClockStamp,
  Document,
  Hlc,
  Id,
  IsoDate,
  IsoDateTime,
  IssuedDocument,
  IssuedRecord,
  Operation,
  Payment,
} from "@inevoice/core";
import type { DesignRecord } from "@inevoice/document/design";

/**
 * The storage port for the v3 model: everything the engine (task M4) may
 * know about where records live. Adapters: in memory (tests), IndexedDB
 * (web), SQLite (desktop, task DT2) — one contract suite holds them equal.
 *
 * What a caller gets behind this interface, in every adapter:
 *
 * - **One changeset, one transaction.** `apply` writes every record of a
 *   changeset or none: a changeset with one bad write leaves nothing behind.
 * - **The model's rules, enforced where the data lives**, so the engine, sync
 *   and import get them alike: every record parsed by its schema on the way
 *   in; issued documents and issued records never changed, tombstoned or
 *   deleted; a draft issued only together with its issued record; numbers
 *   unique per business, and sequences per series and fiscal year; every
 *   asset a record names stored already or in the same changeset; every
 *   write touching a payment or a document checked against the amount bound
 *   with all of that document's live payments; businesses, clients, drafts
 *   and payments tombstoned, never removed; saved designs parsed by the
 *   design schema, never holding a starter's id, and tombstoned too.
 * - **Every problem reported**, deterministically: a refused changeset
 *   rejects with `ChangesetRejected`, whose `problems` name each write's
 *   record and why — first the problems of each write on its own, in write
 *   order, then those between records, in write order.
 * - **A change feed**: after a changeset commits, subscribers hear which
 *   records changed, in commit order — never for a changeset that did not.
 *
 * Reads return what was written, parsed on the way in; issued records come
 * back through `parseIssuedRecord` (frozen, branded, totals never
 * recomputed). Lists leave tombstoned records out unless asked for them.
 */
export interface StoragePort {
  /**
   * Applies every write of `changeset` in one transaction, or none. Resolves
   * with the commit the change feed also reports; rejects with
   * `ChangesetRejected` (nothing written) when any write breaks a rule, and
   * with the backend's own error when the transaction itself fails (nothing
   * written either).
   *
   * **In call order**: of two changesets applied through one adapter, the one
   * applied first commits first (and has the lower `seq`), whatever either
   * carries — a changeset whose assets take time to hash is not overtaken
   * by a later one, so an older edit never lands on top of a newer one.
   * Callers need not wait for one `apply` before the next. Across adapters
   * (other tabs) there is no such order: the engine's (M4).
   *
   * The cost of that order: a changeset carrying a large asset holds up
   * every later changeset on the adapter until its bytes are hashed —
   * measured in review at 60 ms (IndexedDB) and 90 ms (memory) behind a
   * 50 MB asset, against 0.5 ms alone. That is acceptable because the
   * engine holds the user's edits in memory and shows them at once; only
   * their commit waits, and a large asset (a PDF being attached) is rare.
   */
  apply(changeset: Changeset): Promise<Commit>;

  /** One record by id — an issued record by its document's id, an asset by hash. */
  get<T extends Table>(table: T, id: string): Promise<Tables[T] | undefined>;

  /** In id order. */
  listBusinesses(options?: { includeDeleted?: boolean }): Promise<Business[]>;
  /** In id order: sorting by name is the view's, which knows the user's locale. */
  listClients(options?: { includeDeleted?: boolean }): Promise<Client[]>;
  /** By issue date, then id. Every filter given must hold. */
  listDocuments(query?: DocumentQuery): Promise<Document[]>;
  /** One series' issued documents in one fiscal year, by sequence. */
  listIssued(businessId: Id, series: Id, fiscalYear: number): Promise<IssuedDocument[]>;
  /** In id order: a user's saved designs (the starters are code, never stored). */
  listDesigns(options?: { includeDeleted?: boolean }): Promise<DesignRecord[]>;
  /** A document's payments — every payment when no document is named — by date, then id. */
  listPayments(documentId?: Id, options?: { includeDeleted?: boolean }): Promise<Payment[]>;
  /**
   * A document's operations in clock order (`compareOperations`: clock, then
   * device, then id), optionally only those with a clock in `[from, to)`, and
   * at most `limit` of them.
   */
  listOperations(documentId: Id, range?: OperationRange): Promise<Operation[]>;

  hasAsset(hash: AssetHash): Promise<boolean>;
  /**
   * Stores an asset's bytes under its hash — the same as applying a changeset
   * of that one write. Idempotent: bytes already stored are not written again,
   * and the metadata stored first is kept (an asset never changes). Rejects
   * with `ChangesetRejected` when the bytes do not hash to `asset.hash` or are
   * not `asset.size` long.
   */
  putAsset(asset: Asset, bytes: Blob): Promise<void>;
  getAsset(hash: AssetHash): Promise<{ asset: Asset; bytes: Blob } | undefined>;

  /**
   * This device's id, for the clock stamps of the changes it makes. Made on
   * the first open and kept with the data, so it stays the same across
   * reloads; a different device, or a fresh database, has another.
   */
  deviceId(): Promise<Id>;

  /**
   * Calls `listener` after each changeset this adapter commits, in commit
   * order. Only this adapter's own commits: another tab's reach it only
   * through whatever connects the tabs (task M4). A listener that throws does
   * not stop the others or undo the commit; its error is rethrown on its own,
   * where the app's error sink sees it. Returns the unsubscribe function.
   */
  subscribe(listener: (commit: Commit) => void): () => void;

  /** Lets go of the backend. Calls after it reject. */
  close(): void;
}

/**
 * The tables, and the record each holds. Every record is keyed by its `id`,
 * except an issued record — by its document's id, one record per issued
 * document — and an asset — by its hash.
 */
export interface Tables {
  businesses: Business;
  clients: Client;
  documents: Document;
  payments: Payment;
  issuedRecords: IssuedRecord;
  operations: Operation;
  /** An asset's metadata. Its bytes are apart, so no list of assets ever loads them. */
  assets: Asset;
  /** A user's saved designs (PLAN decision 27). */
  designs: DesignRecord;
}

export type Table = keyof Tables;

export const TABLES = [
  "businesses",
  "clients",
  "documents",
  "payments",
  "issuedRecords",
  "operations",
  "assets",
  "designs",
] as const satisfies readonly Table[];

/** The tables whose records are deleted by tombstone (`deletedAt`), never removed. */
export type TombstonedTable = "businesses" | "clients" | "documents" | "payments" | "designs";

type RecordTable = Exclude<Table, "assets">;

/**
 * One write in a changeset.
 *
 * - `put` writes a whole record, new or replacing the stored one. An asset's
 *   bytes travel with it, and are hashed before the transaction opens (Web
 *   Crypto cannot run inside one).
 * - `tombstone` deletes a business, client, draft or payment: the stored
 *   record is kept with `deletedAt` and the stamp of the deletion, so a
 *   device syncing later learns of it instead of bringing it back. A put of
 *   a record with `deletedAt` is a tombstone too (that is how sync delivers
 *   one); this write saves reading the record to make one.
 * - `delete` removes a record for good — only an asset no record names
 *   (garbage, such as an annex removed from a draft). Every other record is
 *   tombstoned or, once issued, kept for ever; a `delete` of one is refused,
 *   saying which.
 */
export type Write =
  | { [T in RecordTable]: { op: "put"; table: T; record: Tables[T] } }[RecordTable]
  | { op: "put"; table: "assets"; record: Asset; bytes: Blob }
  | {
      op: "tombstone";
      table: TombstonedTable;
      id: Id;
      deletedAt: IsoDateTime;
      lastChange: ClockStamp;
    }
  | { op: "delete"; table: Table; id: string };

/** Writes applied together, all or nothing. A record is written at most once in one. */
export interface Changeset {
  writes: readonly Write[];
}

/** One record a commit changed. */
export interface Change {
  table: Table;
  id: string;
  op: Write["op"];
}

/** What a committed changeset changed. `seq` counts this adapter's commits, from 1. */
export interface Commit {
  seq: number;
  changes: Change[];
}

export interface DocumentQuery {
  /** A client's documents (by the buyer's `clientId`); `null`: the Unregistered ones. */
  clientId?: Id | null;
  status?: Document["status"];
  /** Issued (dated) from `from` to `to`, both included. */
  issueDate?: { from?: IsoDate; to?: IsoDate };
  /** Tombstoned drafts too. */
  includeDeleted?: boolean;
}

/** Operations with a clock from `from` (included) to `to` (excluded), at most `limit`. */
export interface OperationRange {
  from?: Hlc;
  to?: Hlc;
  limit?: number;
}

// ---- refusals --------------------------------------------------------------

/**
 * Why one write of a changeset was refused. Every problem names the write
 * (its index in the changeset), the record (table and id; "" where the
 * write did not say) and why, in a
 * message a log or a user can read; `code` says which rule, and the fields
 * beside it the details a caller can act on.
 */
export type Problem = {
  write: number;
  /** The table as the write named it: a malformed write may name one that does not exist. */
  table: string;
  id: string;
  message: string;
} & ProblemDetail;

export type ProblemDetail =
  /** Not a write this port knows: an unknown op or table, a missing record. */
  | { code: "malformed" }
  /** The same record is written twice in one changeset: which one wins is unclear. */
  | { code: "duplicateWrite" }
  /** The record's schema refuses it; one entry per issue, with its path. */
  | { code: "schema"; issues: Array<{ path: string; message: string }> }
  /** Another document already has this number, or this sequence in this series and year. */
  | { code: "unique"; key: "number" | "sequence"; conflictsWith: Id }
  /** An asset the record names is neither stored nor put by this changeset. */
  | { code: "missingAsset"; hash: AssetHash }
  /** A record this one needs is not there: a payment's or operation's document, a tombstone's. */
  | { code: "missingRecord"; missing: { table: Table; id: string } }
  /** A write to an issued document or an issued record, which never change. */
  | { code: "issued" }
  /** An issued document without its issued record, or the other way round, or the two disagree. */
  | { code: "issueIncomplete" }
  /** An amount — the paid amount, the balance — passes ±10^15 minor units. */
  | { code: "amountBound"; path: string }
  /** A `delete` of a record that may only be tombstoned. */
  | { code: "tombstoneOnly" }
  /** A write that would change a record that is only ever appended (an operation). */
  | { code: "appendOnly" }
  /** An asset's bytes do not hash to its name, or are not its size. */
  | { code: "assetMismatch" }
  /** A `delete` of an asset a stored record still names. */
  | { code: "assetInUse"; usedBy: { table: Table; id: string } };

export type ProblemCode = ProblemDetail["code"];

/**
 * A changeset was refused, and nothing of it was written. `problems` lists
 * every problem found — never empty — in a deterministic order.
 */
export class ChangesetRejected extends Error {
  readonly problems: readonly Problem[];

  constructor(problems: readonly Problem[]) {
    const [first] = problems;
    const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : "";
    const what = first ? `${first.table} ${first.id}: ${first.message}` : "refused";
    super(`Nothing was saved: ${what}${more}`);
    this.name = "ChangesetRejected";
    this.problems = problems;
  }
}

/**
 * A stored record no longer reads as its schema says — an issued record a
 * later build's schema refuses, say. Reads reject with this rather than
 * return a record the model would not trust.
 */
export class UnreadableRecord extends Error {
  constructor(
    readonly table: Table,
    readonly id: string,
    reason: string,
  ) {
    super(`The stored ${table} record ${id} cannot be read: ${reason}`);
    this.name = "UnreadableRecord";
  }
}
