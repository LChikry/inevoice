import {
  invoiceFromJSON,
  invoiceToJSON,
  newId,
  type Client,
  type Invoice,
  type InvoiceJSON,
  type Profile,
} from "@invoice-maker/core";
import { storage } from "./data/storage";

const MAX_WARN_BYTES = 25 * 1024 * 1024;

type BackupLine =
  | { type: "profile"; profile: Profile }
  | { type: "client"; client: Client }
  | { type: "invoice"; invoice: InvoiceJSON };

function triggerDownload(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function warnIfLarge(text: string) {
  if (text.length > MAX_WARN_BYTES) {
    alert(
      `Backup is ${(text.length / 1024 / 1024).toFixed(1)} MB. Embedded PDF ` +
        `attachments make base64 backups ~33% larger than the originals.`,
    );
  }
}

/** Download a single invoice as JSON (attachments embedded as base64). */
export async function exportInvoiceJSON(invoice: Invoice): Promise<void> {
  const json = await invoiceToJSON(invoice);
  const text = JSON.stringify(json, null, 2);
  warnIfLarge(text);
  triggerDownload(`INV ${invoice.number ?? invoice.id.slice(0, 8)}.json`, text);
}

/** Download the full local state (profile + clients + all invoices) as JSONL. */
export async function exportAllJSONL(): Promise<void> {
  const [profile, clients, invoices] = await Promise.all([
    storage.getProfile(),
    storage.listClients(),
    storage.listInvoices(),
  ]);

  const lines: string[] = [];
  if (profile) lines.push(JSON.stringify({ type: "profile", profile } satisfies BackupLine));
  for (const client of clients) {
    lines.push(JSON.stringify({ type: "client", client } satisfies BackupLine));
  }
  for (const invoice of invoices) {
    lines.push(
      JSON.stringify({ type: "invoice", invoice: await invoiceToJSON(invoice) } satisfies BackupLine),
    );
  }

  const text = lines.join("\n");
  warnIfLarge(text);
  const stamp = new Date().toISOString().slice(0, 10);
  triggerDownload(`invoice-maker-backup-${stamp}.jsonl`, text);
}

export interface ImportResult {
  invoices: number;
  clients: number;
  profile: boolean;
  duplicated: number;
  skipped: number;
}

/** True when a parsed object is a single-invoice JSON payload. */
function isInvoiceJSON(v: unknown): v is InvoiceJSON {
  return (
    typeof v === "object" &&
    v !== null &&
    (v as { schemaVersion?: unknown }).schemaVersion === 1 &&
    Array.isArray((v as { items?: unknown }).items)
  );
}

export interface ImportOptions {
  /** Decide what to do on an invoice-id collision. Default: duplicate. */
  onCollision?: (invoice: Invoice) => "duplicate" | "skip";
}

async function restoreInvoice(
  json: InvoiceJSON,
  existingIds: Set<string>,
  result: ImportResult,
  opts: ImportOptions,
) {
  let invoice: Invoice = invoiceFromJSON(json);
  if (existingIds.has(invoice.id)) {
    const choice = opts.onCollision?.(invoice) ?? "duplicate";
    if (choice === "skip") {
      result.skipped++;
      return;
    }
    // Import as a duplicate with a fresh id (never clobber an existing one).
    invoice = { ...invoice, id: newId() };
    result.duplicated++;
  }
  await storage.putInvoice(invoice);
  existingIds.add(invoice.id);
  result.invoices++;
}

/**
 * Import a dropped/selected backup. Accepts a single-invoice JSON object or a
 * full JSONL backup. Returns a summary. Invoice-id collisions duplicate with a
 * new id rather than overwriting.
 */
export async function importFromText(
  text: string,
  opts: ImportOptions = {},
): Promise<ImportResult> {
  const result: ImportResult = {
    invoices: 0,
    clients: 0,
    profile: false,
    duplicated: 0,
    skipped: 0,
  };
  const existing = await storage.listInvoices();
  const existingIds = new Set(existing.map((i) => i.id));

  const trimmed = text.trim();
  if (trimmed === "") throw new Error("Empty file.");

  // Single-invoice JSON?
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (isInvoiceJSON(parsed)) {
      await restoreInvoice(parsed, existingIds, result, opts);
      return result;
    }
  } catch {
    // not a single JSON document — fall through to JSONL
  }

  // JSONL: one typed record per line.
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim() !== "");
  for (const line of lines) {
    let rec: BackupLine;
    try {
      rec = JSON.parse(line) as BackupLine;
    } catch {
      result.skipped++;
      continue;
    }
    if (rec.type === "profile") {
      await storage.setProfile(rec.profile);
      result.profile = true;
    } else if (rec.type === "client") {
      await storage.putClient(rec.client);
      result.clients++;
    } else if (rec.type === "invoice") {
      await restoreInvoice(rec.invoice, existingIds, result, opts);
    } else {
      result.skipped++;
    }
  }

  return result;
}

/** Read a File and import it. */
export async function importFromFile(file: File, opts?: ImportOptions): Promise<ImportResult> {
  return importFromText(await file.text(), opts);
}
