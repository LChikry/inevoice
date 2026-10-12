import {
  disambiguateAcronym,
  normalizeAcronym,
  SCHEMA_VERSION,
  type Annex,
  type Client,
  type Invoice,
} from "@invoice-maker/core";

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
