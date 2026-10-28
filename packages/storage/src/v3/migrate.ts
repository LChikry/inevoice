import type Dexie from "dexie";
import { convertV2, type AnnexFile, type MigrationReport } from "@inevoice/core/from-v2";
import { assetHash, type Id } from "@inevoice/core/v3";
import { fingerprint, type DatabaseRows } from "../migrations";
import { META_STORE, STORES, storedIn, V3_STORES, writePlan, type Scope } from "./database";
import type { Write } from "./port";
import { planChangeset, type Hashes } from "./rules";

/**
 * **The migration of today's data**: the v2 tables a database already holds
 * — the owner's real invoices — converted into v3 records, once, when the v3
 * adapter opens the database. The v2 tables are only read: they stay as they
 * were, so a conversion that failed or turned out wrong can be redone, and a
 * later task drops them.
 *
 * Why it is shaped this way. Converting needs the SHA-256 of every annex's
 * bytes, and Web Crypto cannot run inside an IndexedDB transaction — awaiting
 * it lets the transaction commit — so read, convert and write cannot be one
 * transaction. It is the pattern of Q0's move instead (`copyOnce` and its
 * fingerprint): read in one transaction; hash and convert outside any; write
 * in one readwrite transaction that first checks again that nothing changed:
 *
 * 1. **Read** (one read transaction): if the migration record is there, the
 *    migration is done — the v2 rows are read only to compare with the
 *    fingerprint the record keeps, never converted again. If any v3 table
 *    holds a record without that record, it is refused: v3 data is never
 *    overwritten or merged into. Else every v2 row, one consistent state.
 * 2. **Hash and convert** (no transaction): each annex's bytes hashed, one at
 *    a time so that only one PDF is in memory at once; the rows converted by
 *    `convertV2` (pure, in core), which reports what it could not convert.
 * 3. **Write** (one readwrite transaction over the v2 and v3 tables): again,
 *    no migration record and no v3 record — another tab may have finished
 *    first — and the v2 rows still those read (their fingerprint): today's
 *    build in another tab can still write them. Then the records, through
 *    the same rules as every changeset (`planChangeset`), and the migration
 *    record with the report, together. If the v2 rows changed, nothing is
 *    written and the migration starts again from step 1.
 *
 * Where a crash leaves the data, at any point: before step 3 commits, the v3
 * tables hold nothing of it and there is no record — IndexedDB undoes an
 * unfinished transaction whole — so the next open converts from the start;
 * once it commits, everything is there with the record, and no open converts
 * again. Exactly once: the record is written in the transaction that writes
 * the records, and IndexedDB runs readwrite transactions over the same
 * stores one at a time, so of two tabs converting at once the second finds
 * the first's record in step 3 and writes nothing.
 */

/** The `v3_meta` key of the migration record: the report, written with the records. */
export const MIGRATION_KEY = "migrated:v2";

/** The migration record. */
export interface MigrationRecord {
  report: MigrationReport;
  /** Of the v2 rows converted, as Q0's move fingerprints rows: to tell later if they changed. */
  fingerprint: string;
  convertedAt: string;
}

/** What opening did about the v2 tables. */
export type MigrationOutcome =
  /** This open converted them. */
  | { state: "converted"; report: MigrationReport }
  /**
   * An earlier open, or another tab, did: the report it stored. `v2Changed`:
   * the v2 tables no longer hold what was converted — a tab still running
   * today's build saved to them since — so what it saved is not in the v3
   * tables. Nothing converts it again on its own (that would merge into
   * records edited since); the way out is the importer's (task M5).
   */
  | { state: "done"; report: MigrationReport; v2Changed: boolean }
  /** The v3 tables held records already, with no record of a migration: nothing was converted. */
  | { state: "refused"; reason: string };

/** How many times the v2 rows may change under a conversion before it gives up. */
const ATTEMPTS = 3;

const OCCUPIED =
  "The v3 tables already hold records that no migration wrote. They were left as they are, " +
  "and the v2 data was not converted into them.";

/**
 * The conversion could not finish. Nothing was changed — the v2 data is all
 * there, as it was, and nothing of it is in the v3 tables — and the next
 * open tries again.
 */
export class MigrationError extends Error {
  constructor(cause: unknown) {
    super(
      `Could not convert the data saved by the previous version of the app (${describe(cause)}). ` +
        "Nothing was changed: it is all still there, and opening the app again tries again.",
      { cause },
    );
    this.name = "MigrationError";
  }
}

function describe(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  const inner: unknown = (cause as { inner?: unknown }).inner;
  if (inner instanceof Error) return describe(inner);
  return cause.message.trim() || cause.name;
}

/**
 * Converts the v2 tables of `db` (open, at the v3 version) into v3 records,
 * once. `timeZone` dates converted payments in the user's day (see
 * `ConversionOptions.timeZone`); absent, this device's.
 */
export async function migrateV2(
  db: Dexie,
  deviceId: Id,
  timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Promise<MigrationOutcome> {
  // Every table that is not a v3 one is v2's, so a table a v2 version added
  // is read, and fingerprinted, without anyone remembering to.
  const v2Tables = db.tables.map((t) => t.name).filter((name) => !V3_STORES.includes(name));
  const tables = [...v2Tables, ...V3_STORES];

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    // 1. Read.
    const seen = await guarded(() =>
      db.transaction("r", tables, async (tx) => {
        const record = await recordIn(tx);
        if (record) {
          // Read only to compare: a fingerprint, never a conversion.
          const v2Changed = fingerprint(await readRows(tx, v2Tables)) !== record.fingerprint;
          return { state: "done" as const, report: record.report, v2Changed };
        }
        if (await occupied(tx)) return { state: "refused" as const, reason: OCCUPIED };
        return { state: "read" as const, rows: await readRows(tx, v2Tables) };
      }),
    );
    if (seen.state !== "read") return seen;

    // 2. Hash and convert, outside any transaction.
    const prepared = await guarded(async () => {
      const annexFiles = await hashAnnexes(seen.rows["annexBlobs"] ?? []);
      const converted = convertV2(
        {
          profile: profileIn(seen.rows["kv"] ?? []),
          clients: seen.rows["clients"] ?? [],
          invoices: seen.rows["invoices"] ?? [],
          templates: seen.rows["templates"] ?? [],
          annexFiles,
        },
        { deviceId, now: new Date().toISOString(), businessId: crypto.randomUUID(), timeZone },
      );
      const writes: Write[] = [];
      const hashes = new Map<number, { hash: string; size: number }>();
      for (const record of converted.businesses)
        writes.push({ op: "put", table: "businesses", record });
      for (const record of converted.clients) writes.push({ op: "put", table: "clients", record });
      for (const { asset, bytes } of converted.assets) {
        // Hashed in this step already, from these very bytes.
        hashes.set(writes.length, { hash: asset.hash, size: asset.size });
        writes.push({ op: "put", table: "assets", record: asset, bytes });
      }
      for (const record of converted.documents)
        writes.push({ op: "put", table: "documents", record });
      for (const record of converted.payments)
        writes.push({ op: "put", table: "payments", record });
      return {
        writes,
        hashes: hashes as Hashes,
        report: converted.report,
        print: fingerprint(seen.rows),
      };
    });

    // 3. Write, if nothing changed meanwhile.
    const written = await guarded(() =>
      db.transaction("rw", tables, async (tx) => {
        const record = await recordIn(tx);
        // Another tab converted these same rows first (or rows it read: the
        // next open compares them).
        if (record) return { state: "done" as const, report: record.report, v2Changed: false };
        if (await occupied(tx)) return { state: "refused" as const, reason: OCCUPIED };
        if (fingerprint(await readRows(tx, v2Tables)) !== prepared.print)
          return { state: "changed" as const };
        const plan = await planChangeset(
          { writes: prepared.writes },
          storedIn(tx),
          prepared.hashes,
        );
        await writePlan(tx, plan);
        const stored: MigrationRecord = {
          report: prepared.report,
          fingerprint: prepared.print,
          convertedAt: new Date().toISOString(),
        };
        await tx.table(META_STORE).put({ key: MIGRATION_KEY, value: stored });
        return { state: "converted" as const, report: prepared.report };
      }),
    );
    if (written.state !== "changed") return written;
  }
  throw new MigrationError(
    new Error(
      "the previous version's data kept changing while it was converted: " +
        "a tab running it is still saving",
    ),
  );
}

/** `run()`, with any failure as a `MigrationError`: nothing was written. */
async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw err instanceof MigrationError ? err : new MigrationError(err);
  }
}

async function recordIn(db: Scope): Promise<MigrationRecord | undefined> {
  const row = (await db.table(META_STORE).get(MIGRATION_KEY)) as
    { value: MigrationRecord } | undefined;
  return row?.value;
}

async function occupied(db: Scope): Promise<boolean> {
  for (const store of Object.values(STORES)) {
    if ((await db.table(store).count()) > 0) return true;
  }
  return false;
}

/** Every row of `tables`, each in primary-key order: what the fingerprint compares. */
async function readRows(db: Scope, tables: readonly string[]): Promise<Record<string, unknown[]>> {
  const rows: Record<string, unknown[]> = {};
  for (const table of tables) rows[table] = await db.table(table).toArray();
  return rows satisfies DatabaseRows;
}

function profileIn(kv: readonly unknown[]): unknown {
  const row = kv.find(
    (r) => typeof r === "object" && r !== null && (r as { key?: unknown }).key === "profile",
  );
  return row === undefined ? undefined : (row as { value?: unknown }).value;
}

/**
 * Each annex's bytes, hashed: by invoice id, then annex id. One at a time,
 * so a library of large PDFs is never all in memory at once; a row that
 * holds no bytes is left out, and the conversion reports its annex.
 */
async function hashAnnexes(
  rows: readonly unknown[],
): Promise<Map<string, Map<string, AnnexFile<Blob>>>> {
  const files = new Map<string, Map<string, AnnexFile<Blob>>>();
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const { invoiceId, annexId, data } = row as {
      invoiceId?: unknown;
      annexId?: unknown;
      data?: unknown;
    };
    if (typeof invoiceId !== "string" || typeof annexId !== "string" || !(data instanceof Blob))
      continue;
    const bytes = new Uint8Array(await data.arrayBuffer());
    const file: AnnexFile<Blob> = {
      hash: await assetHash(bytes),
      size: bytes.byteLength,
      bytes: data,
    };
    const ofInvoice = files.get(invoiceId) ?? new Map<string, AnnexFile<Blob>>();
    ofInvoice.set(annexId, file);
    files.set(invoiceId, ofInvoice);
  }
  return files;
}
