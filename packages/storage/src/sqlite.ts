/// <reference path="./node-sqlite.d.ts" />
import { DatabaseSync, type StatementSync } from "node:sqlite";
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
import { ASSET_NAMING_TABLES, hashAssetWrites, namesAsset, planChangeset, type Plan, type Stored } from "./rules";

/**
 * The SQLite adapter (desktop: the utility process, PLAN DT1), on Node's own
 * `node:sqlite` — no native module to rebuild per Electron version. It keeps
 * the whole contract with the rules every adapter shares (`planChangeset`),
 * and the database file is a real library: one row per record, the record as
 * JSON (every record is JSON by its schema — patch values are `z.json()`),
 * so a user or a support session can open it with any SQLite tool.
 *
 * - **One changeset at a time, in call order**, as the other adapters:
 *   `apply` queues behind the one called before it, hashing included.
 * - **All or nothing.** A changeset is planned and written inside one
 *   `BEGIN IMMEDIATE` transaction, which holds the write lock from its
 *   first read, so no other connection (a backup, DT2) writes between the
 *   rules' reads and the writes; any failure rolls it back whole. Unlike
 *   IndexedDB, a SQLite transaction stays open across `await`s, so the
 *   rules' async reads need no special care (ARCHITECTURE invariant 22 is
 *   Dexie's).
 * - **The database enforces the keys too**: issued documents are unique by
 *   (business, series, fiscal year, sequence) and by (business, number), as
 *   the IndexedDB indexes are — a draft's NULLs never collide.
 * - **WAL**, with `synchronous = FULL`: a commit is on disk when `apply`
 *   resolves, and readers never block the writer.
 *
 * One process owns the file: the engine is its only writer (ARCHITECTURE 23).
 */
export class SqliteStorage implements StoragePort {
  private readonly db: DatabaseSync;
  private readonly device: Id;
  private queue: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private readonly feed = new ChangeFeed();
  private closed = false;
  private closing: Promise<void> | undefined;
  private readonly statements = new Map<string, StatementSync>();

  /**
   * `path`: the library's file, made if missing; `":memory:"` for tests.
   * Throws, leaving the file as it was, when it is not a library this
   * version can read (a newer Inevoice made it).
   */
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      // Read before anything is written: a newer file is left exactly as it is.
      const version = Number(this.db.prepare("PRAGMA user_version").get()?.["user_version"] ?? 0);
      if (version > LIBRARY_SCHEMA_VERSION) {
        throw new Error(
          `This library was made by a newer version of Inevoice (library version ${version}; this one reads up to ${LIBRARY_SCHEMA_VERSION}). Install the newer version to open it.`,
        );
      }
      this.db.exec(SCHEMA);
      if (version < LIBRARY_SCHEMA_VERSION) this.db.exec(`PRAGMA user_version = ${LIBRARY_SCHEMA_VERSION}`);
      this.device = this.ensureDeviceId();
    } catch (err) {
      this.db.close();
      throw err;
    }
  }

  async apply(changeset: Changeset): Promise<Commit> {
    // Refused once closed; one applied before `close` still commits (the file closes after it).
    this.ensureOpen();
    const run = this.queue.then(async () => {
      const hashes = await hashAssetWrites(changeset);
      this.db.exec("BEGIN IMMEDIATE");
      let changes: Commit["changes"];
      try {
        const plan = await planChangeset(changeset, this.stored(), hashes);
        // Read before the writes, so the writes themselves run in one synchronous step.
        const bytes = await Promise.all(plan.bytes.map(async (b) => ({ hash: b.hash, bytes: new Uint8Array(await b.bytes.arrayBuffer()) })));
        this.write(plan, bytes);
        this.db.exec("COMMIT");
        changes = plan.changes;
      } catch (err) {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
        throw err;
      }
      const commit: Commit = { seq: ++this.seq, changes };
      this.feed.emit(commit);
      return structuredClone(commit);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** What the rules read: inside `apply`'s transaction, the state it will write over. */
  private stored(): Stored {
    return {
      get: async (table, id) => this.raw(table, id),
      paymentsOf: async (documentId) => this.rows<Payment>("SELECT value FROM payments WHERE document_id = ?", documentId),
      issuedWith: async (key) => {
        const row =
          key.key === "number"
            ? this.statement("SELECT id FROM documents WHERE business_id = ? AND number = ?").get(key.businessId, key.number)
            : this.statement(
                "SELECT id FROM documents WHERE business_id = ? AND series = ? AND fiscal_year = ? AND sequence = ?",
              ).get(key.businessId, key.series, key.fiscalYear, key.sequence);
        return row === undefined ? undefined : (row["id"] as Id);
      },
      assetUsers: async (hash) => {
        // A scan, as in IndexedDB: deleting an asset is garbage collection, never on the editing path.
        const users: Array<{ table: Table; id: string }> = [];
        for (const table of ASSET_NAMING_TABLES) {
          for (const row of this.statement(`SELECT id, value FROM ${TABLE[table]}`).all()) {
            if (namesAsset(table, JSON.parse(row["value"] as string), hash)) users.push({ table, id: row["id"] as string });
          }
        }
        return users;
      },
    };
  }

  /** Writes a planned changeset: the caller holds the transaction. */
  private write(plan: Plan, bytes: Array<{ hash: AssetHash; bytes: Uint8Array }>): void {
    for (const { table, id, value } of plan.puts) {
      const json = JSON.stringify(value);
      switch (table) {
        case "documents": {
          const d = value as Document;
          const issued = d.status === "issued" ? (d as IssuedDocument) : undefined;
          this.statement(
            `INSERT OR REPLACE INTO documents (id, value, client_id, status, issue_date, business_id, series, fiscal_year, sequence, number)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            id,
            json,
            d.buyer?.clientId ?? null,
            d.status,
            d.issueDate,
            d.businessId,
            issued?.series ?? null,
            issued?.fiscalYear ?? null,
            issued?.sequence ?? null,
            issued?.number ?? null,
          );
          break;
        }
        case "payments":
          this.statement("INSERT OR REPLACE INTO payments (id, value, document_id) VALUES (?, ?, ?)").run(id, json, (value as Payment).documentId);
          break;
        case "operations": {
          const o = value as Operation;
          this.statement("INSERT OR REPLACE INTO operations (id, value, document_id, ms, counter, device_id) VALUES (?, ?, ?, ?, ?, ?)").run(
            id,
            json,
            o.documentId,
            o.hlc.ms,
            o.hlc.counter,
            o.deviceId,
          );
          break;
        }
        default:
          this.statement(`INSERT OR REPLACE INTO ${TABLE[table]} (id, value) VALUES (?, ?)`).run(id, json);
      }
    }
    for (const b of bytes) this.statement("INSERT OR REPLACE INTO asset_bytes (hash, bytes) VALUES (?, ?)").run(b.hash, b.bytes);
    for (const { id } of plan.deletes) {
      this.statement("DELETE FROM assets WHERE id = ?").run(id);
      this.statement("DELETE FROM asset_bytes WHERE hash = ?").run(id);
    }
  }

  async get<T extends Table>(table: T, id: string): Promise<Tables[T] | undefined> {
    this.ensureOpen();
    const raw = this.raw(table, id);
    if (raw === undefined) return undefined;
    if (table === "issuedRecords") {
      const parsed = parseIssuedRecord(raw);
      if (!parsed.ok) throw new UnreadableRecord(table, id, parsed.error);
      return parsed.record as Tables[T];
    }
    return raw as Tables[T];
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
    // Narrowed by the most selective index the query names, as IndexedDB's;
    // every filter is then applied by `documentMatches`, so no index changes an answer.
    const { from, to } = query.issueDate ?? {};
    const candidates =
      typeof query.clientId === "string"
        ? this.rows<Document>("SELECT value FROM documents WHERE client_id = ?", query.clientId)
        : from !== undefined || to !== undefined
          ? this.rows<Document>(
              "SELECT value FROM documents WHERE issue_date >= ? AND issue_date <= ?",
              from ?? "",
              to ?? "￿",
            )
          : query.status !== undefined
            ? this.rows<Document>("SELECT value FROM documents WHERE status = ?", query.status)
            : this.rows<Document>("SELECT value FROM documents");
    return candidates
      .filter((d) => documentMatches(d, query))
      .sort((a, b) => byText(a.issueDate, b.issueDate) || byText(a.id, b.id));
  }

  async listIssued(businessId: Id, series: Id, fiscalYear: number): Promise<IssuedDocument[]> {
    this.ensureOpen();
    return this.rows<IssuedDocument>(
      "SELECT value FROM documents WHERE business_id = ? AND series = ? AND fiscal_year = ? AND sequence IS NOT NULL ORDER BY sequence",
      businessId,
      series,
      fiscalYear,
    );
  }

  async listPayments(documentId?: Id, options: { includeDeleted?: boolean } = {}): Promise<Payment[]> {
    this.ensureOpen();
    const payments =
      documentId === undefined
        ? this.rows<Payment>("SELECT value FROM payments")
        : this.rows<Payment>("SELECT value FROM payments WHERE document_id = ?", documentId);
    return payments
      .filter((p) => options.includeDeleted || p.deletedAt === undefined)
      .sort((a, b) => byText(a.date, b.date) || byText(a.id, b.id));
  }

  async listOperations(documentId: Id, range: OperationRange = {}): Promise<Operation[]> {
    this.ensureOpen();
    if (range.limit !== undefined && range.limit <= 0) return [];
    const where = ["document_id = ?"];
    const args: Array<string | number> = [documentId];
    if (range.from) {
      where.push("(ms > ? OR (ms = ? AND counter >= ?))");
      args.push(range.from.ms, range.from.ms, range.from.counter);
    }
    if (range.to) {
      where.push("(ms < ? OR (ms = ? AND counter < ?))");
      args.push(range.to.ms, range.to.ms, range.to.counter);
    }
    // The model's order (`compareOperations`): clock, device, id. Ids and
    // device ids are ASCII, so SQLite's byte order is the code-unit order the
    // model compares by, and a limit takes the same first operations.
    const limit = range.limit !== undefined ? ` LIMIT ${Math.floor(range.limit)}` : "";
    const ops = this.rows<Operation>(
      `SELECT value FROM operations WHERE ${where.join(" AND ")} ORDER BY ms, counter, device_id, id${limit}`,
      ...args,
    );
    return ops.sort(compareOperations);
  }

  async hasAsset(hash: AssetHash): Promise<boolean> {
    this.ensureOpen();
    return this.statement("SELECT 1 FROM assets WHERE id = ?").get(hash) !== undefined;
  }

  async putAsset(asset: Asset, bytes: Blob): Promise<void> {
    await this.apply({ writes: [{ op: "put", table: "assets", record: asset, bytes }] });
  }

  async getAsset(hash: AssetHash): Promise<{ asset: Asset; bytes: Blob } | undefined> {
    this.ensureOpen();
    const asset = this.raw("assets", hash) as Asset | undefined;
    const row = this.statement("SELECT bytes FROM asset_bytes WHERE hash = ?").get(hash);
    if (asset === undefined || row === undefined) return undefined;
    return { asset, bytes: new Blob([row["bytes"] as Uint8Array<ArrayBuffer>], { type: asset.mediaType }) };
  }

  async deviceId(): Promise<Id> {
    this.ensureOpen();
    return this.device;
  }

  subscribe(listener: (commit: Commit) => void): () => void {
    return this.feed.subscribe(listener);
  }

  /**
   * Closes the file once the changesets already applied have committed;
   * resolves when it is closed (its WAL checkpointed into it), so the file
   * can then be copied or replaced.
   */
  close(): Promise<void> {
    if (!this.closing) {
      this.closed = true;
      this.closing = this.queue.then(() => this.db.close());
    }
    return this.closing;
  }

  private ensureOpen(): void {
    if (this.closed) throw new Error("This storage is closed");
  }

  private statement(sql: string): StatementSync {
    let s = this.statements.get(sql);
    if (s === undefined) {
      s = this.db.prepare(sql);
      this.statements.set(sql, s);
    }
    return s;
  }

  private raw(table: Table, id: string): unknown {
    const row = this.statement(`SELECT value FROM ${TABLE[table]} WHERE id = ?`).get(id);
    return row === undefined ? undefined : JSON.parse(row["value"] as string);
  }

  private rows<T>(sql: string, ...args: Array<string | number>): T[] {
    return this.statement(sql)
      .all(...args)
      .map((r) => JSON.parse(r["value"] as string) as T);
  }

  private live<T extends { id: string; deletedAt?: string }>(table: Table, includeDeleted = false): T[] {
    this.ensureOpen();
    return this.rows<T>(`SELECT value FROM ${TABLE[table]}`)
      .filter((r) => includeDeleted || r.deletedAt === undefined)
      .sort((a, b) => byText(a.id, b.id));
  }

  private ensureDeviceId(): Id {
    // In one write transaction, so two processes opening a fresh file at once agree on one id.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db.prepare("SELECT value FROM meta WHERE key = 'deviceId'").get();
      const id = row === undefined ? crypto.randomUUID() : (row["value"] as string);
      if (row === undefined) this.db.prepare("INSERT INTO meta (key, value) VALUES ('deviceId', ?)").run(id);
      this.db.exec("COMMIT");
      return id;
    } catch (err) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw err;
    }
  }
}

/** Each port table's SQL table. An issued record is keyed by its document's id, an asset by its hash, as the port says. */
const TABLE: Record<Table, string> = {
  businesses: "businesses",
  clients: "clients",
  documents: "documents",
  payments: "payments",
  issuedRecords: "issued_records",
  operations: "operations",
  assets: "assets",
  designs: "designs",
};

/**
 * The library file's schema version (`PRAGMA user_version`). A file with a
 * higher one was made by a newer Inevoice and is refused, untouched. Until
 * the first public alpha (A4) a change to the tables may start the file
 * afresh; from then on, raising this comes with a migration from every
 * earlier version, tested on files the older builds made.
 */
export const LIBRARY_SCHEMA_VERSION = 1;

/**
 * The library's tables. Until the first public alpha a change here may start
 * the file afresh rather than migrate it (PLAN decision 18) — say so in the
 * change that does. Columns beside `value` are copies of record fields, kept
 * for the indexes and keys only; the record is always read from `value`.
 */
const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS businesses (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS designs (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS issued_records (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS asset_bytes (hash TEXT PRIMARY KEY, bytes BLOB NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  client_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'issued')),
  issue_date TEXT NOT NULL,
  business_id TEXT NOT NULL,
  series TEXT,
  fiscal_year INTEGER,
  sequence INTEGER,
  number TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS documents_client ON documents (client_id);
CREATE INDEX IF NOT EXISTS documents_status ON documents (status);
CREATE INDEX IF NOT EXISTS documents_issue_date ON documents (issue_date);
CREATE UNIQUE INDEX IF NOT EXISTS documents_sequence ON documents (business_id, series, fiscal_year, sequence);
CREATE UNIQUE INDEX IF NOT EXISTS documents_number ON documents (business_id, number);
CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, value TEXT NOT NULL, document_id TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS payments_document ON payments (document_id);
CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  document_id TEXT NOT NULL,
  ms INTEGER NOT NULL,
  counter INTEGER NOT NULL,
  device_id TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS operations_order ON operations (document_id, ms, counter, device_id, id);
`;
