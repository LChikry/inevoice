import { SCHEMA_VERSION, type Annex, type Invoice } from "@invoice-maker/core";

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
