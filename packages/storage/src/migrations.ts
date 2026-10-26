import {
  disambiguateAcronym,
  normalizeAcronym,
  SCHEMA_VERSION,
  type Annex,
  type Client,
  type Invoice,
} from "@inevoice/core";

/**
 * Converting rows written by an earlier build, in place, when the database is
 * opened. Kept apart from the adapter and free of Dexie so each step is a pure
 * function over a row.
 *
 * The project charter does not *require* any of this — it is not deployed and
 * there is no compatibility obligation. It exists because the alternative was
 * worse than the forty lines it costs: without it, the first screen after an
 * upgrade throws on `invoice.annexes` for every database that already has an
 * invoice in it, and the only way forward is to wipe it.
 */

/** A stored annex's bytes, as the `annexBlobs` table holds them. */
export interface AnnexBlobRow {
  invoiceId: string;
  annexId: string;
  data: Blob;
}

/** An invoice row as schema version 1 stored it: annex bytes inline. */
export interface InvoiceRowV1 extends Record<string, unknown> {
  id: string;
  attachments?: Array<{ id: string; title: string; fileName: string; data: Blob }>;
}

/**
 * v1 → v2: annex bytes move off the invoice row, and the stored `letter` is
 * dropped (it is the annex's position — see `annexLetter`).
 */
export function splitAnnexBytes(row: InvoiceRowV1): { invoice: Invoice; blobs: AnnexBlobRow[] } {
  const { attachments = [], ...rest } = row;
  const annexes: Annex[] = attachments.map((a) => ({
    id: a.id,
    title: a.title,
    fileName: a.fileName,
    sizeBytes: a.data.size,
  }));
  return {
    invoice: { ...rest, schemaVersion: SCHEMA_VERSION, annexes } as unknown as Invoice,
    blobs: attachments.map((a) => ({ invoiceId: row.id, annexId: a.id, data: a.data })),
  };
}

/**
 * v2 → v3, invoices: `issueDate` became required. A row without one takes the
 * day it was created — the best record there is of when it was issued.
 */
export function withIssueDate(row: Invoice): Invoice {
  if (typeof row.issueDate === "string" && row.issueDate !== "") return row;
  return { ...row, issueDate: row.createdAt.slice(0, 10) };
}

/**
 * v2 → v3, clients: acronyms become normalised and unique, ready for the unique
 * index that v4 adds. Returns only the clients that had to change.
 *
 * The oldest client keeps a contested acronym and later ones are suffixed
 * (`AI` → `AI2`), the way a new client's suggestion always has been. Invoices
 * already numbered under the old prefix keep their numbers.
 */
export function uniqueAcronyms(clients: readonly Client[]): Client[] {
  const taken = new Set<string>();
  const changed: Client[] = [];
  const oldestFirst = [...clients].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const client of oldestFirst) {
    const acronym = disambiguateAcronym(normalizeAcronym(client.acronym) || "INV", taken);
    taken.add(acronym);
    if (acronym !== client.acronym) changed.push({ ...client, acronym });
  }
  return changed;
}

/**
 * Every row of a database, by table, each table in primary-key order — read in
 * one transaction, so it is one consistent state. What the move between
 * databases (`dexie.ts`) copies and compares.
 */
export type DatabaseRows = Readonly<Record<string, readonly unknown[]>>;

export function rowCount(rows: DatabaseRows): number {
  return Object.values(rows).reduce((n, list) => n + list.length, 0);
}

/**
 * A digest of every row, so that a database read later can be told apart from
 * the one read now: equal fingerprints mean the same rows, with the same values,
 * in the same tables.
 *
 * Deterministic because IndexedDB returns rows in key order and a structured
 * clone keeps property order, so reading the same stored rows twice gives the
 * same JSON. A Blob counts by its size and type, not its bytes: reading every
 * PDF to hash it could take seconds, and stored bytes never change in place —
 * `putInvoice` does not rewrite bytes already stored, and a new file is a new
 * annex with a new id.
 *
 * Not cryptographic and not meant to be: it detects that a build wrote to a
 * database, not an adversary. Two 32-bit multiply-xorshift lanes (the mixing of
 * bryc's public-domain cyrb53) give 64 bits, plus the JSON's length.
 */
export function fingerprint(rows: DatabaseRows): string {
  const tables = Object.keys(rows).sort();
  const text = JSON.stringify(
    tables.map((table) => [table, rows[table]]),
    (_key, value: unknown) => {
      if (value instanceof Blob) return { blob: [value.size, value.type] };
      if (typeof value === "bigint") return { bigint: String(value) };
      return value;
    },
  );
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (h: number) => (h >>> 0).toString(16).padStart(8, "0");
  return `${text.length}:${hex(h2)}${hex(h1)}`;
}
