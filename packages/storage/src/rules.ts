import {
  amountBoundProblem,
  blobHash,
  AssetSchema,
  BusinessSchema,
  ClientSchema,
  DocumentSchema,
  IssuedRecordSchema,
  OperationSchema,
  PaymentSchema,
  type AssetHash,
  type Business,
  type Document,
  type Id,
  type IssuedDocument,
  type IssuedRecordData,
  type Payment,
} from "@inevoice/core";
import { designAssets, DesignRecordSchema, type DesignRecord } from "@inevoice/document/design";
import {
  ChangesetRejected,
  TABLES,
  type Change,
  type Problem,
  type ProblemDetail,
  type Table,
  type Write,
} from "./port";

/**
 * The rules of `StoragePort.apply`, once, for every adapter: an adapter
 * supplies reads of what it has stored (`Stored`, inside its transaction)
 * and gets back either the exact writes to make (`Plan`) or the refusal.
 * Nothing here knows a backend, so the in-memory, IndexedDB and SQLite
 * adapters cannot disagree about a rule — only about how they store.
 *
 * Checked in two passes, so a reference may point at a record later in the
 * same changeset ("stored already or in the same changeset"):
 * 1. each write on its own — its shape, its schema, and what it may do to the
 *    record stored under its key (an issued document is never written again);
 * 2. between records, against the state the changeset would leave — the
 *    stored records with every write of pass 1 that passed laid over them:
 *    referenced assets and documents exist, an issued document comes with its
 *    issued record, numbers and sequences are unique, amounts stay bounded.
 * Every problem of both passes is reported, pass 1 first, each in write order.
 */

/** What the rules read of the stored state — inside the adapter's transaction. */
export interface Stored {
  /** The stored record, as the adapter keeps it (an issued record as plain data). */
  get(table: Table, id: string): Promise<unknown>;
  /** Every payment recorded against `documentId`, tombstoned ones too. */
  paymentsOf(documentId: Id): Promise<Payment[]>;
  /** The document already stored with this number or sequence, if any. */
  issuedWith(key: UniqueKey): Promise<Id | undefined>;
  /** Every stored record that names `hash`: a document's annex, an issued record's PDF or font. */
  assetUsers(hash: AssetHash): Promise<Array<{ table: Table; id: string }>>;
}

/** The two keys an issued document is unique by. */
export type UniqueKey =
  | { key: "number"; businessId: Id; number: string }
  | { key: "sequence"; businessId: Id; series: Id; fiscalYear: number; sequence: number };

export function uniqueKeys(doc: IssuedDocument): UniqueKey[] {
  return [
    {
      key: "sequence",
      businessId: doc.businessId,
      series: doc.series,
      fiscalYear: doc.fiscalYear,
      sequence: doc.sequence,
    },
    { key: "number", businessId: doc.businessId, number: doc.number },
  ];
}

/** A unique key as one string, for the in-memory index and for comparing two keys. */
export function uniqueKeyString(k: UniqueKey): string {
  return k.key === "number"
    ? JSON.stringify([k.key, k.businessId, k.number])
    : JSON.stringify([k.key, k.businessId, k.series, k.fiscalYear, k.sequence]);
}

/** What `apply` stores once the changeset has passed. */
export interface Plan {
  /** Records to store whole under their key, as parsed (an issued record as plain data). */
  puts: Array<{ table: Table; id: string; value: unknown }>;
  /** Bytes of assets not stored yet. */
  bytes: Array<{ hash: AssetHash; bytes: Blob }>;
  /** Records to remove: only ever unused assets. */
  deletes: Array<{ table: "assets"; id: string }>;
  /** What the commit reports, in write order. */
  changes: Change[];
}

/** An asset write's bytes, hashed: by write index. */
export type Hashes = ReadonlyMap<number, { hash: AssetHash; size: number }>;

/**
 * Hashes the bytes of every asset a changeset puts. Web Crypto cannot run
 * inside an IndexedDB transaction — awaiting it lets the transaction commit
 * — so every adapter calls this before opening one. One asset at a time, so
 * only one is in memory at once. A write whose bytes are not a Blob is left
 * out, and the rules refuse it. It rejects when a Blob cannot be read (its
 * file gone, say): `apply` then rejects with that error, nothing written,
 * and the changesets queued behind it go on.
 */
export async function hashAssetWrites(changeset: unknown): Promise<Hashes> {
  const hashes = new Map<number, { hash: AssetHash; size: number }>();
  const writes = writesOf(changeset);
  if (writes === undefined) return hashes;
  for (const [i, w] of writes.entries()) {
    const bytes =
      isObject(w) && w["op"] === "put" && w["table"] === "assets" ? w["bytes"] : undefined;
    if (!(bytes instanceof Blob)) continue;
    // Streamed past a few MB: a 200 MB backup's asset is never whole in memory.
    hashes.set(i, await blobHash(bytes));
  }
  return hashes;
}

/** One write after pass 1: what it would leave stored under its key. */
interface Staged {
  write: number;
  op: Write["op"];
  table: Table;
  id: string;
  /** The parsed record a put or tombstone leaves; absent for a delete. */
  value?: unknown;
  bytes?: Blob;
  /** An asset put whose bytes are stored already: written nowhere, reported nowhere. */
  already?: boolean;
}

/** What the rules need of a zod schema; storage does not depend on zod itself. */
interface Schema {
  safeParse(raw: unknown):
    | { success: true; data: unknown }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> };
      };
}

const SCHEMAS: Record<Table, Schema> = {
  businesses: BusinessSchema,
  clients: ClientSchema,
  documents: DocumentSchema,
  payments: PaymentSchema,
  issuedRecords: IssuedRecordSchema,
  operations: OperationSchema,
  assets: AssetSchema,
  designs: DesignRecordSchema,
};

const TOMBSTONED: ReadonlySet<string> = new Set(["businesses", "clients", "documents", "payments", "designs"]);

/**
 * The writes to make for `changeset`, given what is `stored` and the hashes
 * of its assets' bytes — or `ChangesetRejected` with every problem found.
 * Never writes anything itself. `changeset` is typed `unknown` on purpose:
 * it crosses worker and IPC boundaries, so its shape is checked here too.
 */
export async function planChangeset(
  changeset: unknown,
  stored: Stored,
  hashes: Hashes,
): Promise<Plan> {
  const writes = writesOf(changeset);
  if (writes === undefined) {
    throw new ChangesetRejected([
      {
        write: -1,
        table: "",
        id: "",
        code: "malformed",
        message: "A changeset is { writes: [...] }",
      },
    ]);
  }

  const problems: Problem[] = [];
  const staged: Staged[] = [];
  const byKey = new Map<string, Staged>();
  const seen = new Set<string>();

  // Pass 1: each write on its own.
  for (const [write, w] of writes.entries()) {
    const refuse = (table: string, id: string, detail: ProblemDetail, message: string) =>
      problems.push({ write, table, id, message, ...detail } as Problem);

    const shape = envelope(w);
    if (!shape.ok) {
      refuse(shape.table, shape.id, { code: "malformed" }, shape.message);
      continue;
    }
    const { op, table, id } = shape;
    const key = `${table}\u0000${id}`;
    if (seen.has(key)) {
      refuse(table, id, { code: "duplicateWrite" }, "Written twice in one changeset");
      continue;
    }
    seen.add(key);

    const result = await checkAlone(shape, write, stored, hashes);
    if (!result.ok) {
      refuse(table, id, result.detail, result.message);
      continue;
    }
    const entry: Staged = { write, op, table, id, ...result.staged };
    staged.push(entry);
    byKey.set(key, entry);
  }

  // Pass 2: between records, over the state the changeset leaves.
  const after = (table: Table, id: string): Promise<unknown> => {
    const entry = byKey.get(`${table}\u0000${id}`);
    if (entry) return Promise.resolve(entry.value);
    return stored.get(table, id);
  };
  const assetThere = async (hash: AssetHash): Promise<boolean> => {
    const entry = byKey.get(`assets\u0000${hash}`);
    if (entry) return entry.op === "put";
    return (await stored.get("assets", hash)) !== undefined;
  };
  const issuedKeys = new Map<string, Id>();
  const boundChecked = new Set<Id>();

  for (const entry of staged) {
    const { write, table, id } = entry;
    const refuse = (detail: ProblemDetail, message: string) =>
      problems.push({ write, table, id, message, ...detail } as Problem);

    const missingAssets = async (named: Iterable<AssetHash>) => {
      for (const hash of new Set(named)) {
        if (!(await assetThere(hash))) {
          refuse({ code: "missingAsset", hash }, `Names an asset that is not stored: ${hash}`);
        }
      }
    };
    const checkBound = async (documentId: Id) => {
      if (boundChecked.has(documentId)) return;
      boundChecked.add(documentId);
      const doc = (await after("documents", documentId)) as Document | undefined;
      if (doc === undefined) return;
      const payments = await paymentsAfter(documentId, stored, staged);
      const over = amountBoundProblem(doc, payments);
      if (over) {
        const path = over.path.join(".");
        refuse({ code: "amountBound", path }, `Document ${documentId}: ${over.message}`);
      }
    };

    if (entry.op === "delete") {
      // Only assets reach here (pass 1 refused every other delete).
      const users = await assetUsersAfter(id, stored, staged);
      if (users.length > 0) {
        const usedBy = users[0]!;
        refuse({ code: "assetInUse", usedBy }, `Still named by ${usedBy.table} ${usedBy.id}`);
      }
      continue;
    }

    switch (table) {
      case "documents": {
        const doc = entry.value as Document;
        // Its business and its client are not looked up, on purpose: a
        // document holds both as snapshots and renders without them, and
        // sync (or an import) may deliver a document before the business or
        // client record it came from — or after the client was tombstoned.
        // Refusing it would lose the document; grouping by a client that is
        // not there is the views' to show (as Unregistered or by name).
        await missingAssets(doc.annexes.map((a) => a.assetHash));
        if (doc.status === "issued") {
          const record = byKey.get(`issuedRecords\u0000${id}`)?.value as
            IssuedRecordData | undefined;
          if (record === undefined) {
            refuse(
              { code: "issueIncomplete" },
              "An issued document is written with its issued record",
            );
          } else if (!sameData(record.document, doc)) {
            refuse({ code: "issueIncomplete" }, "Its issued record holds a different document");
          }
          for (const k of uniqueKeys(doc)) {
            const s = uniqueKeyString(k);
            const other = issuedKeys.get(s) ?? (await stored.issuedWith(k));
            if (other !== undefined && other !== id) {
              const what =
                k.key === "number"
                  ? `number ${doc.number}`
                  : `sequence ${doc.sequence} of series ${doc.series} in ${doc.fiscalYear}`;
              refuse(
                { code: "unique", key: k.key, conflictsWith: other },
                `Document ${other} already has ${what}`,
              );
            } else {
              issuedKeys.set(s, id);
            }
          }
        }
        await checkBound(id);
        break;
      }
      case "payments": {
        const payment = entry.value as Payment;
        // Its document must be there — the bound needs it — but may be a
        // tombstoned draft: a payment recorded on another device before the
        // draft was deleted here still arrives by sync, and is money that
        // moved. It counts for the draft's totals like any live payment.
        if ((await after("documents", payment.documentId)) === undefined) {
          refuse(
            { code: "missingRecord", missing: { table: "documents", id: payment.documentId } },
            `Paid against a document that is not stored: ${payment.documentId}`,
          );
          break;
        }
        await checkBound(payment.documentId);
        // A payment moved off a document changes that document's balance too.
        const before = (await stored.get("payments", id)) as Payment | undefined;
        if (before && before.documentId !== payment.documentId) await checkBound(before.documentId);
        break;
      }
      case "issuedRecords": {
        const record = entry.value as IssuedRecordData;
        const doc = byKey.get(`documents\u0000${id}`)?.value as Document | undefined;
        if (doc?.status !== "issued") {
          refuse(
            { code: "issueIncomplete" },
            "An issued record is written with the document it issues, in the same changeset",
          );
        }
        // The frozen design's pictures too: the issued page is laid out from it.
        await missingAssets([record.pdf, ...record.fonts, ...designAssets(record.design.design)]);
        break;
      }
      case "businesses": {
        const b = entry.value as Business;
        await missingAssets([b.logo, b.signature].filter((h): h is AssetHash => h !== undefined));
        break;
      }
      case "designs":
        await missingAssets(designAssets(entry.value as DesignRecord));
        break;
      case "operations": {
        const documentId = (entry.value as { documentId: Id }).documentId;
        if ((await after("documents", documentId)) === undefined) {
          refuse(
            { code: "missingRecord", missing: { table: "documents", id: documentId } },
            `An operation on a document that is not stored: ${documentId}`,
          );
        }
        break;
      }
      default:
        break;
    }
  }

  if (problems.length > 0) throw new ChangesetRejected(problems);

  const plan: Plan = { puts: [], bytes: [], deletes: [], changes: [] };
  for (const entry of staged) {
    if (entry.already) continue;
    plan.changes.push({ table: entry.table, id: entry.id, op: entry.op });
    if (entry.op === "delete") {
      plan.deletes.push({ table: "assets", id: entry.id });
      continue;
    }
    plan.puts.push({ table: entry.table, id: entry.id, value: entry.value });
    if (entry.bytes) plan.bytes.push({ hash: entry.id, bytes: entry.bytes });
  }
  return plan;
}

// ---- pass 1 -----------------------------------------------------------------

type Envelope =
  | { ok: true; op: "put"; table: Table; id: string; record: unknown; bytes: unknown }
  | { ok: true; op: "tombstone"; table: Table; id: string; deletedAt: unknown; lastChange: unknown }
  | { ok: true; op: "delete"; table: Table; id: string }
  | { ok: false; table: string; id: string; message: string };

/** A write's op, table and key, or what is wrong with its shape. */
function envelope(w: unknown): Envelope {
  if (!isObject(w)) return { ok: false, table: "", id: "", message: "A write is an object" };
  const tableName = typeof w["table"] === "string" ? w["table"] : "";
  if (!(TABLES as readonly string[]).includes(tableName)) {
    return { ok: false, table: tableName, id: "", message: `No table called "${tableName}"` };
  }
  const table = tableName as Table;
  const op = w["op"];
  if (op === "put") {
    const record = w["record"];
    const id = keyOf(table, record);
    if (id === undefined)
      return { ok: false, table, id: "", message: "A put carries a record with its key" };
    return { ok: true, op, table, id, record, bytes: w["bytes"] };
  }
  const id = typeof w["id"] === "string" ? w["id"] : undefined;
  if (id === undefined)
    return { ok: false, table, id: "", message: `A ${String(op)} names its record's id` };
  if (op === "tombstone") {
    return { ok: true, op, table, id, deletedAt: w["deletedAt"], lastChange: w["lastChange"] };
  }
  if (op === "delete") return { ok: true, op, table, id };
  return {
    ok: false,
    table,
    id,
    message: `No write called "${String(op)}": put, tombstone or delete`,
  };
}

/** A record's key in its table: the id, an issued record's document id, an asset's hash. */
function keyOf(table: Table, record: unknown): string | undefined {
  const key =
    table === "issuedRecords"
      ? field(field(record, "document"), "id")
      : table === "assets"
        ? field(record, "hash")
        : field(record, "id");
  return typeof key === "string" ? key : undefined;
}

type Alone =
  | { ok: true; staged: Pick<Staged, "value" | "bytes" | "already"> }
  | { ok: false; detail: ProblemDetail; message: string };

const refused = (detail: ProblemDetail, message: string): Alone => ({ ok: false, detail, message });

const ISSUED = refused({ code: "issued" }, "Issued: it is never changed, tombstoned or deleted");
const APPEND_ONLY = refused({ code: "appendOnly" }, "The operation log is only appended to");

function parse(
  table: Table,
  raw: unknown,
): { ok: true; value: unknown } | Extract<Alone, { ok: false }> {
  const result = SCHEMAS[table].safeParse(raw);
  if (result.success) return { ok: true, value: result.data };
  const issues = result.error.issues.map((i) => ({
    path: i.path.map(String).join("."),
    message: i.message,
  }));
  const message = issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; ");
  return { ok: false, detail: { code: "schema", issues }, message };
}

/** Pass 1 for one write: what it leaves under its key, or why it may not. */
async function checkAlone(
  w: Extract<Envelope, { ok: true }>,
  write: number,
  stored: Stored,
  hashes: Hashes,
): Promise<Alone> {
  const { table, id } = w;

  if (w.op === "delete") {
    switch (table) {
      case "assets":
        if ((await stored.get("assets", id)) === undefined) {
          return refused({ code: "missingRecord", missing: { table, id } }, "No such asset");
        }
        return { ok: true, staged: {} };
      case "issuedRecords":
        return ISSUED;
      case "operations":
        return APPEND_ONLY;
      case "documents": {
        const doc = (await stored.get("documents", id)) as Document | undefined;
        if (doc?.status === "issued") return ISSUED;
        return refused({ code: "tombstoneOnly" }, "A draft is deleted by tombstone, never removed");
      }
      default:
        return refused(
          { code: "tombstoneOnly" },
          "Deleted by tombstone, never removed: a device syncing later must learn of it",
        );
    }
  }

  if (w.op === "tombstone") {
    if (table === "issuedRecords") return ISSUED;
    if (table === "operations") return APPEND_ONLY;
    if (!TOMBSTONED.has(table)) {
      return refused({ code: "malformed" }, "An asset is deleted, not tombstoned");
    }
    const before = await stored.get(table, id);
    if (before === undefined) {
      return refused(
        { code: "missingRecord", missing: { table, id } },
        "No such record to tombstone",
      );
    }
    if (table === "documents" && (before as Document).status === "issued") return ISSUED;
    const parsed = parse(table, {
      ...(before as object),
      deletedAt: w.deletedAt,
      lastChange: w.lastChange,
    });
    return parsed.ok ? { ok: true, staged: { value: parsed.value } } : parsed;
  }

  // A put.
  const parsed = parse(table, w.record);
  if (!parsed.ok) return parsed;
  switch (table) {
    case "assets": {
      if (!(w.bytes instanceof Blob)) {
        return refused({ code: "malformed" }, "An asset is put with its bytes, as a Blob");
      }
      const hashed = hashes.get(write);
      const asset = parsed.value as { hash: AssetHash; size: number };
      if (hashed === undefined || hashed.hash !== asset.hash) {
        return refused({ code: "assetMismatch" }, "Its bytes do not hash to its name");
      }
      if (hashed.size !== asset.size) {
        return refused(
          { code: "assetMismatch" },
          `Its bytes are ${hashed.size} long, not ${asset.size}`,
        );
      }
      // Stored once: the bytes and the first metadata stay.
      const already = (await stored.get("assets", id)) !== undefined;
      return { ok: true, staged: { value: parsed.value, bytes: w.bytes, already } };
    }
    case "documents": {
      const before = (await stored.get("documents", id)) as Document | undefined;
      if (before?.status === "issued") return ISSUED;
      return { ok: true, staged: { value: parsed.value } };
    }
    case "issuedRecords":
      // Parsed with `IssuedRecordSchema` — its totals checked against
      // themselves — and never compared with `computeTotals`: that
      // comparison is `freezeIssuedRecord`'s, made once, by whatever issues
      // (the engine, M2). The port cannot tell an issue on this device from
      // a record issued elsewhere under older totals rules (sync, import),
      // and refusing those would make records that were sent unstorable.
      if ((await stored.get("issuedRecords", id)) !== undefined) return ISSUED;
      return { ok: true, staged: { value: parsed.value } };
    case "operations":
      if ((await stored.get("operations", id)) !== undefined) return APPEND_ONLY;
      return { ok: true, staged: { value: parsed.value } };
    default:
      return { ok: true, staged: { value: parsed.value } };
  }
}

// ---- pass 2 helpers ---------------------------------------------------------

/** Every payment `documentId` has once the changeset is applied, tombstoned ones too. */
async function paymentsAfter(
  documentId: Id,
  stored: Stored,
  staged: readonly Staged[],
): Promise<Payment[]> {
  const byId = new Map((await stored.paymentsOf(documentId)).map((p) => [p.id, p]));
  for (const entry of staged) {
    if (entry.table !== "payments" || entry.value === undefined) continue;
    const p = entry.value as Payment;
    if (p.documentId === documentId) byId.set(p.id, p);
    else byId.delete(p.id);
  }
  return [...byId.values()];
}

/** The records that name `hash` once the changeset is applied. */
async function assetUsersAfter(
  hash: AssetHash,
  stored: Stored,
  staged: readonly Staged[],
): Promise<Array<{ table: Table; id: string }>> {
  const rewritten = new Map(staged.map((e) => [`${e.table}\u0000${e.id}`, e]));
  const users = (await stored.assetUsers(hash)).filter((u) => {
    const entry = rewritten.get(`${u.table}\u0000${u.id}`);
    return entry === undefined || namesAsset(entry.table, entry.value, hash);
  });
  for (const entry of staged) {
    if (
      namesAsset(entry.table, entry.value, hash) &&
      !users.some((u) => u.table === entry.table && u.id === entry.id)
    ) {
      users.push({ table: entry.table, id: entry.id });
    }
  }
  return users;
}

/** The tables whose records can name an asset (`namesAsset`): what deleting one scans. */
export const ASSET_NAMING_TABLES = ["documents", "issuedRecords", "businesses", "designs"] as const;

/** Whether a record of `table` names the asset `hash`. */
export function namesAsset(table: Table, record: unknown, hash: AssetHash): boolean {
  if (record === undefined) return false;
  if (table === "documents") return (record as Document).annexes.some((a) => a.assetHash === hash);
  if (table === "issuedRecords") {
    const r = record as IssuedRecordData;
    return r.pdf === hash || r.fonts.includes(hash) || designAssets(r.design.design).includes(hash);
  }
  if (table === "businesses") {
    const b = record as Business;
    return b.logo === hash || b.signature === hash;
  }
  if (table === "designs") return designAssets(record).includes(hash);
  return false;
}

/**
 * Whether two parsed records hold the same data. Property order does not
 * count — two builders of one document may list its keys differently.
 */
export function sameData(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (!isObject(v) || Array.isArray(v)) return v;
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, v[k]]),
    );
  });
}

// ---- small reads -------------------------------------------------------------

function writesOf(changeset: unknown): readonly unknown[] | undefined {
  const writes = field(changeset, "writes");
  return Array.isArray(writes) ? writes : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function field(value: unknown, key: string): unknown {
  return isObject(value) ? value[key] : undefined;
}
