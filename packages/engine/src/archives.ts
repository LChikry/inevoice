import {
  compareStamps,
  type AssetHash,
  type Business,
  type Client,
  type ClockStamp,
  type Document,
  type IssuedRecord,
  type Payment,
} from "@inevoice/core";
import { designAssets, isStarterId, type DesignRecord } from "@inevoice/document";
import type { ArchiveContents, ArchiveRead } from "@inevoice/formats";
import type { StoragePort, Write } from "@inevoice/storage";

/**
 * Backups and `.invoice` packages, the engine's side (task M5): what goes
 * into one, read from storage; and how one comes back in — a plan of one
 * changeset per record, so a record storage refuses (a number already
 * taken here, a payment over the bound) is reported and the rest still go
 * in. The archive format itself is `@inevoice/formats`'.
 */

/** Everything in the library: every record, tombstones included, and every file they name. */
export async function libraryContents(storage: StoragePort): Promise<ArchiveContents> {
  const [businesses, clients, documents, payments, designs] = await Promise.all([
    storage.listBusinesses({ includeDeleted: true }),
    storage.listClients({ includeDeleted: true }),
    storage.listDocuments({ includeDeleted: true }),
    storage.listPayments(undefined, { includeDeleted: true }),
    storage.listDesigns({ includeDeleted: true }),
  ]);
  return contentsOf(storage, { businesses, clients, documents, payments, designs });
}

/** One document, carried: it, its payments, its issued record, its business and client, its saved design, and their files. */
export async function documentContents(storage: StoragePort, id: string): Promise<ArchiveContents | undefined> {
  const doc = await storage.get("documents", id);
  if (!doc || (doc as { deletedAt?: string }).deletedAt !== undefined) return undefined;
  const business = await storage.get("businesses", doc.businessId);
  const clientId = doc.buyer?.clientId;
  const client = clientId ? await storage.get("clients", clientId) : undefined;
  // A starter is code, the same in every library; a saved design travels with the document.
  const design = isStarterId(doc.designId) ? undefined : await storage.get("designs", doc.designId);
  return contentsOf(storage, {
    businesses: business ? [business] : [],
    clients: client ? [client] : [],
    documents: [doc],
    payments: await storage.listPayments(id),
    designs: design ? [design] : [],
  });
}

/**
 * The documents `from` holds issued that `here` lacks or holds only as a
 * draft, each carried as `documentContents` carries one, merged — or
 * undefined if there are none. For a library replaced by an older copy of
 * itself (a snapshot restored, desktop): an invoice that was sent never
 * vanishes from it, nor leaves a gap in the numbering.
 */
export async function issuedMissing(
  from: StoragePort,
  here: (id: string) => Document | undefined,
): Promise<ArchiveContents | undefined> {
  const carried: ArchiveContents[] = [];
  for (const doc of await from.listDocuments({ status: "issued" })) {
    if (here(doc.id)?.status === "issued") continue;
    const contents = await documentContents(from, doc.id);
    if (contents) carried.push(contents);
  }
  if (carried.length === 0) return undefined;
  const once = <T extends { id: string }>(lists: T[][]): T[] => [...new Map(lists.flat().map((r) => [r.id, r])).values()];
  return {
    businesses: once(carried.map((c) => c.businesses)),
    clients: once(carried.map((c) => c.clients)),
    documents: once(carried.map((c) => c.documents)),
    payments: once(carried.map((c) => c.payments)),
    designs: once(carried.map((c) => c.designs)),
    issuedRecords: [...new Map(carried.flatMap((c) => c.issuedRecords).map((r) => [r.document.id, r])).values()],
    assets: [...new Map(carried.flatMap((c) => c.assets).map((a) => [a.asset.hash, a])).values()],
  };
}

async function contentsOf(
  storage: StoragePort,
  r: { businesses: Business[]; clients: Client[]; documents: Document[]; payments: Payment[]; designs: DesignRecord[] },
): Promise<ArchiveContents> {
  const issuedRecords: IssuedRecord[] = [];
  for (const d of r.documents) {
    if (d.status !== "issued") continue;
    const record = await storage.get("issuedRecords", d.id);
    if (record) issuedRecords.push(record);
  }
  const hashes = new Set<AssetHash>();
  for (const d of r.documents) for (const a of d.annexes) hashes.add(a.assetHash);
  // A business's logo and signature, a design's pictures (DS3).
  for (const b of r.businesses) for (const h of [b.logo, b.signature]) if (h !== undefined) hashes.add(h);
  for (const d of r.designs) for (const h of designAssets(d)) hashes.add(h);
  for (const rec of issuedRecords) {
    hashes.add(rec.pdf);
    for (const f of rec.fonts) hashes.add(f);
    for (const h of designAssets(rec.design.design)) hashes.add(h);
  }
  const assets: ArchiveContents["assets"] = [];
  for (const hash of [...hashes].sort()) {
    const asset = await storage.get("assets", hash);
    if (!asset) continue; // named but not stored: the port never lets that happen
    assets.push({
      asset,
      bytes: async () => {
        const found = await storage.getAsset(hash);
        if (!found) throw new Error(`The file ${hash.slice(0, 12)}… went missing while the archive was written`);
        return found.bytes;
      },
    });
  }
  return { ...r, issuedRecords, assets };
}

/** One step of an import: the writes of one record (an issued document with its issued record), and how to report it. */
export interface ImportStep {
  entry: string;
  table: "businesses" | "clients" | "documents" | "payments" | "designs";
  record: Business | Client | Document | Payment | DesignRecord;
  /** What the library held when this was planned: the step goes ahead only if it still does. */
  here: Business | Client | Document | Payment | DesignRecord | undefined;
  writes: Write[];
}

export interface ImportPlan {
  steps: ImportStep[];
  /** Records already here as they are, or here newer. */
  unchanged: number;
  problems: Array<{ entry: string; message: string }>;
  /** What the user should know that is not a problem: a draft here that comes back issued. */
  notices: string[];
}

/**
 * Which records of `read` to write, in an order storage accepts —
 * designs, businesses, clients, documents, then payments (a payment needs
 * its document) — given `current`, the records the library holds now.
 *
 * Last writer wins, as sync will: a record here with a later stamp is kept.
 * An issued document is never replaced (it is immutable), and a draft here
 * that the archive holds issued becomes issued — with its issued record, in
 * one changeset, as the port requires. A stamp more than the drift allowance
 * ahead is re-stamped with `stamp()`, the rule the engine applies on open.
 */
export function planImport(
  read: ArchiveRead,
  current: {
    get(table: ImportStep["table"], id: string): Business | Client | Document | Payment | DesignRecord | undefined;
  },
  restamp: (s: ClockStamp) => ClockStamp | undefined,
): ImportPlan {
  const plan: ImportPlan = { steps: [], unchanged: 0, problems: [...read.problems], notices: [] };
  const issued = new Map(read.records.issuedRecords.map((r) => [r.document.id, r]));
  const consider = <T extends Business | Client | Document | Payment | DesignRecord>(
    table: ImportStep["table"],
    folder: string,
    record: T,
  ) => {
    const entry = `${folder}/${record.id}.json`;
    const here = current.get(table, record.id) as T | undefined;
    if (here && JSON.stringify(here) === JSON.stringify(record)) {
      plan.unchanged++;
      return;
    }
    if (table === "documents") {
      const doc = record as unknown as Document;
      if (here && (here as unknown as Document).status === "issued") {
        // Issued here: never changed, whatever the archive says.
        plan.unchanged++;
        return;
      }
      if (doc.status === "issued") {
        const rec = issued.get(doc.id);
        if (!rec) {
          plan.problems.push({ entry, message: "An issued document without its issued record (its PDF as sent); left out" });
          return;
        }
        if (here) {
          plan.notices.push(
            `The draft that is ${(here as unknown as Document).buyer?.name ? `for ${(here as unknown as Document).buyer!.name}` : "unnamed"} was issued elsewhere as ${doc.number}: it now shows as issued, and any change made to it here since is replaced.`,
          );
        }
        plan.steps.push({
          entry,
          table,
          record: doc,
          here,
          writes: [
            { op: "put", table: "documents", record: doc },
            { op: "put", table: "issuedRecords", record: rec },
          ],
        });
        return;
      }
    }
    if (here && compareStamps(here.lastChange, record.lastChange) >= 0) {
      plan.unchanged++; // the one here is as new or newer
      return;
    }
    const stamp = restamp(record.lastChange);
    const next = (stamp ? { ...record, lastChange: stamp } : record) as T;
    plan.steps.push({ entry, table, record: next, here, writes: [{ op: "put", table, record: next } as Write] });
  };
  for (const d of read.records.designs) consider("designs", "designs", d);
  for (const b of read.records.businesses) consider("businesses", "businesses", b);
  for (const c of read.records.clients) consider("clients", "clients", c);
  for (const d of read.records.documents) consider("documents", "documents", d);
  for (const p of read.records.payments) consider("payments", "payments", p);
  for (const rec of read.records.issuedRecords) {
    if (!read.records.documents.some((d) => d.id === rec.document.id)) {
      plan.problems.push({ entry: `issued/${rec.document.id}.json`, message: "An issued record without its document; left out" });
    }
  }
  return plan;
}
