import {
  AssetSchema,
  blobHash,
  BusinessSchema,
  ClientSchema,
  DocumentSchema,
  parseIssuedRecord,
  PaymentSchema,
  type Asset,
  type AssetHash,
  type Business,
  type Client,
  type Document,
  type IssuedRecord,
  type Payment,
} from "@inevoice/core";
import { DesignRecordSchema, type DesignRecord } from "@inevoice/document/design";
import { z } from "zod";
import { readZip, writeZip, type ZipInput } from "./zip";

/**
 * **Archives** (task M5): what leaves the app to be kept or carried, and
 * comes back. Two kinds, one format — a zip:
 *
 * - a **backup** holds the whole library;
 * - an **`.invoice` package** holds one document: its record, its payments,
 *   its issued record when it is issued (with the PDF as sent and the fonts
 *   it was set in), and the files its annexes are.
 *
 * Inside: `manifest.json` (what this is, which format version, which build
 * made it), one JSON entry per record (`businesses/<id>.json`,
 * `clients/…`, `documents/…`, `payments/…`, `designs/…` (a user's saved
 * designs; a package holds the one its document uses, if it is one),
 * `issued/<document id>.json`),
 * and each asset once, by hash: its metadata at `assets/<hash>.json`, its
 * bytes at `assets/<hash>`, stored as they are (PDFs and fonts compress
 * little; deflating them would cost time for nothing).
 *
 * **Memory stays flat.** An asset's bytes go into the archive by reference
 * and come out as a slice of it (`zip.ts`), hashed a slice at a time, so a
 * 200 MB backup is never one buffer (nor, as JSON with base64 was, one
 * string).
 *
 * **Reading never fails as a whole** once the manifest says it is ours
 * (an archive cut short still gives every entry before the cut):
 * every entry is checked on its own — its JSON, a `__proto__` key (zod would
 * drop one without a word), its schema, an asset's bytes against its name —
 * and a bad one is reported and left out. Whether what was read may be
 * stored (an issued number taken, a payment over the bound) is the
 * engine's to decide when it imports.
 */

export const ARCHIVE_FORMAT = "inevoice";
export const ARCHIVE_VERSION = 1;

export type ArchiveKind = "backup" | "document";

/** The records an archive holds, by table. */
export interface ArchiveRecords {
  businesses: Business[];
  clients: Client[];
  documents: Document[];
  payments: Payment[];
  issuedRecords: IssuedRecord[];
  designs: DesignRecord[];
}

/** What to write: the records, and each asset they name with a way to read its bytes. */
export interface ArchiveContents extends ArchiveRecords {
  assets: Array<{ asset: Asset; bytes: () => Promise<Blob> }>;
}

export interface ArchiveRead {
  kind: ArchiveKind;
  /** The build that wrote it. */
  appVersion: string;
  createdAt: string;
  records: ArchiveRecords;
  /** Each asset whose bytes were whole and matched their name, once. */
  assets: Map<AssetHash, { asset: Asset; bytes: Blob }>;
  /** Each entry left out, and why, in the words the user is shown. */
  problems: Array<{ entry: string; message: string }>;
}

const ManifestSchema = z.object({
  format: z.literal(ARCHIVE_FORMAT),
  version: z.int().min(1),
  kind: z.enum(["backup", "document"]),
  appVersion: z.string(),
  createdAt: z.string(),
});

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value, null, 1));

/** Writes an archive of `kind` holding `contents`. */
export async function writeArchive(
  kind: ArchiveKind,
  contents: ArchiveContents,
  meta: { appVersion: string; createdAt: string },
): Promise<Blob> {
  const inputs: ZipInput[] = [{ name: "manifest.json", data: json({ format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, kind, ...meta }) }];
  for (const b of contents.businesses) inputs.push({ name: `businesses/${b.id}.json`, data: json(b) });
  for (const c of contents.clients) inputs.push({ name: `clients/${c.id}.json`, data: json(c) });
  for (const d of contents.documents) inputs.push({ name: `documents/${d.id}.json`, data: json(d) });
  for (const p of contents.payments) inputs.push({ name: `payments/${p.id}.json`, data: json(p) });
  for (const r of contents.issuedRecords) inputs.push({ name: `issued/${r.document.id}.json`, data: json(r) });
  for (const d of contents.designs) inputs.push({ name: `designs/${d.id}.json`, data: json(d) });
  const seen = new Set<string>();
  for (const { asset, bytes } of contents.assets) {
    if (seen.has(asset.hash)) continue;
    seen.add(asset.hash);
    inputs.push({ name: `assets/${asset.hash}.json`, data: json(asset) }, { name: `assets/${asset.hash}`, data: await bytes() });
  }
  return writeZip(inputs);
}

/** Reads an archive; refuses only a file that is not one of ours. */
export async function readArchive(file: Blob): Promise<ArchiveRead> {
  let zip: Awaited<ReturnType<typeof readZip>>;
  try {
    zip = await readZip(file);
  } catch (err) {
    throw new Error(`This file is not an Inevoice backup or .invoice package: ${err instanceof Error ? err.message : String(err)}`);
  }
  const problems: ArchiveRead["problems"] = [];
  if (zip.damaged) problems.push({ entry: "(the archive)", message: `Damaged — ${zip.damaged}; what came before was read` });

  const texts = new Map<string, string>();
  const files = new Map<string, Blob>();
  for (const e of zip.entries) {
    if (e.name.endsWith("/")) continue;
    if (texts.has(e.name) || files.has(e.name)) {
      problems.push({ entry: e.name, message: "In the archive twice; the first was read" });
      continue;
    }
    const isBytes = /^assets\/[0-9a-f]{64}$/.test(e.name);
    if (!isBytes && !e.name.endsWith(".json")) {
      problems.push({ entry: e.name, message: "Not a part of an Inevoice archive; left out" });
      continue;
    }
    try {
      const data = await e.read();
      if (isBytes) files.set(e.name.slice("assets/".length), data instanceof Blob ? data : new Blob([data as BlobPart]));
      else texts.set(e.name, new TextDecoder().decode(data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data));
    } catch (err) {
      problems.push({ entry: e.name, message: `Could not be read: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  const manifestText = texts.get("manifest.json");
  const manifestJson = manifestText === undefined ? undefined : parseJson(manifestText);
  const manifest = manifestJson && "value" in manifestJson ? ManifestSchema.safeParse(manifestJson.value) : undefined;
  if (!manifest?.success) throw new Error("This file is not an Inevoice backup or .invoice package");
  if (manifest.data.version > ARCHIVE_VERSION) {
    throw new Error(`This archive was made by a newer Inevoice (format ${manifest.data.version}); update the app to open it`);
  }
  texts.delete("manifest.json");

  // An archive written before designs were records has no designs/ folder: none to read.
  const records: ArchiveRecords = { businesses: [], clients: [], documents: [], payments: [], issuedRecords: [], designs: [] };
  const assetMeta = new Map<string, Asset>();
  for (const [name, text] of [...texts].sort(([a], [b]) => a.localeCompare(b))) {
    const parsed = parseJson(text);
    if ("error" in parsed) {
      problems.push({ entry: name, message: parsed.error });
      continue;
    }
    const [folder, file] = name.split("/") as [string, string | undefined];
    const id = file?.replace(/\.json$/, "");
    const check = <T extends { id?: string }>(schema: z.ZodType<T>, into: T[]) => {
      const r = schema.safeParse(parsed.value);
      if (!r.success) problems.push({ entry: name, message: `Not a valid record: ${z.prettifyError(r.error).split("\n")[0]}` });
      else if (r.data.id !== id) problems.push({ entry: name, message: "Its file name and its id disagree" });
      else into.push(r.data);
    };
    switch (folder) {
      case "businesses":
        check(BusinessSchema, records.businesses);
        break;
      case "clients":
        check(ClientSchema, records.clients);
        break;
      case "documents":
        check(DocumentSchema as unknown as z.ZodType<Document>, records.documents);
        break;
      case "payments":
        check(PaymentSchema, records.payments);
        break;
      case "designs":
        check(DesignRecordSchema as unknown as z.ZodType<DesignRecord>, records.designs);
        break;
      case "issued": {
        const r = parseIssuedRecord(parsed.value);
        if (!r.ok) problems.push({ entry: name, message: `Not a valid issued record: ${r.error}` });
        else if (r.record.document.id !== id) problems.push({ entry: name, message: "Its file name and its document disagree" });
        else records.issuedRecords.push(r.record);
        break;
      }
      case "assets": {
        const r = AssetSchema.safeParse(parsed.value);
        if (!r.success || r.data.hash !== id) problems.push({ entry: name, message: "Not a valid file description" });
        else assetMeta.set(r.data.hash, r.data);
        break;
      }
      default:
        problems.push({ entry: name, message: "Not a part of an Inevoice archive; left out" });
    }
  }

  const assets: ArchiveRead["assets"] = new Map();
  for (const [hash, bytes] of files) {
    const meta = assetMeta.get(hash);
    if (!meta) {
      problems.push({ entry: `assets/${hash}`, message: "A file without its description; left out" });
      continue;
    }
    const got = await blobHash(bytes);
    if (got.hash !== hash || got.size !== meta.size) problems.push({ entry: `assets/${hash}`, message: "The file is damaged: its bytes do not match its name" });
    else assets.set(hash, { asset: meta, bytes: new Blob([bytes], { type: meta.mediaType }) });
  }
  for (const hash of assetMeta.keys()) {
    if (!files.has(hash)) problems.push({ entry: `assets/${hash}.json`, message: "Its file is missing from the archive" });
  }

  return { kind: manifest.data.kind, appVersion: manifest.data.appVersion, createdAt: manifest.data.createdAt, records, assets, problems };
}

/**
 * JSON, refused when any object in it has a `__proto__` key: zod skips such
 * a key silently, so a record holding one would lose it without a word.
 */
function parseJson(text: string): { value: unknown } | { error: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (err) {
    return { error: `Not readable JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (hasProtoKey(value)) return { error: "Holds a “__proto__” key, which the app cannot keep; left out" };
  return { value };
}

function hasProtoKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasProtoKey);
  if (value === null || typeof value !== "object") return false;
  // JSON.parse makes `__proto__` an own key: it shows up here.
  return Object.keys(value).some((k) => k === "__proto__" || hasProtoKey((value as Record<string, unknown>)[k]));
}
