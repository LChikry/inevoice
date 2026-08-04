import { BackupLineSchema, ClientSchema, formatIssues, ProfileSchema } from "../schema";
import { invoiceToJSON, parseInvoiceJSON } from "../serialization";
import type { Client, Invoice, Profile, SlotName } from "../types";

/**
 * Backup text ↔ validated records.
 *
 * Knows the two file shapes (a single-invoice `.json` object and a full
 * `.jsonl` backup) and nothing else: no storage, no DOM, no policy about what
 * to do with what it decodes. Every record it emits has already been through
 * the schemas, so downstream code never sees an unvalidated payload.
 */

export type BackupRecord =
  | { kind: "profile"; profile: Profile }
  | { kind: "client"; client: Client }
  | { kind: "invoice"; invoice: Invoice; coercedSlots: SlotName[] };

export interface InvalidRecord {
  /** 1-based line number in the source file (1 for a single-invoice JSON). */
  line: number;
  /** Something the user can recognise the record by, when we could read one. */
  label?: string;
  reason: string;
}

export interface DecodedBackup {
  records: BackupRecord[];
  invalid: InvalidRecord[];
}

function labelOf(raw: unknown): string | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const o = raw as Record<string, unknown>;
  const inv = (o.invoice ?? (o.schemaVersion === 1 ? o : undefined)) as
    | Record<string, unknown>
    | undefined;
  if (inv) {
    const n = inv.number ?? inv.id;
    return typeof n === "string" ? n : undefined;
  }
  const client = o.client as Record<string, unknown> | undefined;
  if (client && typeof client.name === "string") return client.name;
  return undefined;
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Decode one already-parsed JSONL line into a record, or explain why not. */
function decodeLine(raw: unknown, line: number): BackupRecord | InvalidRecord {
  const parsed = BackupLineSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      line,
      ...(labelOf(raw) !== undefined ? { label: labelOf(raw)! } : {}),
      reason: formatIssues(parsed.error),
    };
  }
  const rec = parsed.data;
  if (rec.type === "profile") return { kind: "profile", profile: rec.profile };
  if (rec.type === "client") return { kind: "client", client: rec.client };
  // The line schema validated the invoice's JSON shape; parseInvoiceJSON
  // rebuilds the runtime record (base64 → Blob) and coerces the slot ids.
  const { invoice, coercedSlots } = parseInvoiceJSON(rec.invoice);
  return { kind: "invoice", invoice, coercedSlots };
}

function isInvalid(v: BackupRecord | InvalidRecord): v is InvalidRecord {
  return !("kind" in v);
}

/**
 * Decode backup text. Invalid records are collected rather than thrown, so one
 * bad line never costs the user the rest of the file. Only a file we cannot
 * make sense of at all throws.
 */
export function decodeBackup(text: string): DecodedBackup {
  const trimmed = text.trim();
  if (trimmed === "") throw new Error("Empty file.");

  const records: BackupRecord[] = [];
  const invalid: InvalidRecord[] = [];

  // A whole-file parse means either a single-invoice export or a one-line
  // JSONL backup. Try it as a backup line first — that shape is unambiguous.
  let whole: unknown;
  let wholeParsed = false;
  try {
    whole = JSON.parse(trimmed);
    wholeParsed = true;
  } catch {
    // Not a single JSON document — it is (or should be) JSONL.
  }

  if (wholeParsed) {
    if (BackupLineSchema.safeParse(whole).success) {
      const decoded = decodeLine(whole, 1);
      if (isInvalid(decoded)) invalid.push(decoded);
      else records.push(decoded);
      return { records, invalid };
    }
    try {
      const { invoice, coercedSlots } = parseInvoiceJSON(whole);
      records.push({ kind: "invoice", invoice, coercedSlots });
    } catch (err) {
      invalid.push({
        line: 1,
        ...(labelOf(whole) !== undefined ? { label: labelOf(whole)! } : {}),
        reason: reasonOf(err),
      });
    }
    return { records, invalid };
  }

  const lines = trimmed.split(/\r?\n/);
  lines.forEach((text, i) => {
    if (text.trim() === "") return;
    const line = i + 1;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      invalid.push({ line, reason: `Not valid JSON — ${reasonOf(err)}` });
      return;
    }
    let decoded: BackupRecord | InvalidRecord;
    try {
      decoded = decodeLine(raw, line);
    } catch (err) {
      decoded = {
        line,
        ...(labelOf(raw) !== undefined ? { label: labelOf(raw)! } : {}),
        reason: reasonOf(err),
      };
    }
    if (isInvalid(decoded)) invalid.push(decoded);
    else records.push(decoded);
  });

  return { records, invalid };
}

/** A single invoice as pretty-printed JSON, attachments embedded as base64. */
export async function encodeInvoiceJSON(invoice: Invoice): Promise<string> {
  return JSON.stringify(await invoiceToJSON(invoice), null, 2);
}

/** The full local state as JSONL: profile first, then clients, then invoices. */
export async function encodeBackupJSONL(state: {
  profile?: Profile | undefined;
  clients: readonly Client[];
  invoices: readonly Invoice[];
}): Promise<string> {
  const lines: string[] = [];
  if (state.profile) lines.push(JSON.stringify({ type: "profile", profile: state.profile }));
  for (const client of state.clients) {
    lines.push(JSON.stringify({ type: "client", client }));
  }
  for (const invoice of state.invoices) {
    lines.push(JSON.stringify({ type: "invoice", invoice: await invoiceToJSON(invoice) }));
  }
  return lines.join("\n");
}
