import { BackupLineSchema, coerceSlots, formatIssues } from "../schema";
import { invoiceToJSON, parseInvoiceJSON } from "../serialization";
import type {
  AnnexBytes,
  Client,
  Invoice,
  PortableInvoice,
  Profile,
  SlotName,
  Template,
} from "../types";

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
  | { kind: "template"; template: Template; coercedSlots: SlotName[] }
  | { kind: "invoice"; invoice: Invoice; annexBytes: AnnexBytes; coercedSlots: SlotName[] };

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

/** A JSONL line names what it carries; a single-invoice export has no `type`. */
function isBackupLine(raw: unknown): raw is { type: string } & Record<string, unknown> {
  return (
    typeof raw === "object" &&
    raw !== null &&
    typeof (raw as Record<string, unknown>).type === "string"
  );
}

function labelOf(raw: unknown): string | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const o = raw as Record<string, unknown>;
  for (const named of [o.client, o.template] as Array<Record<string, unknown> | undefined>) {
    if (named && typeof named.name === "string") return named.name;
  }
  const inv = (isBackupLine(raw) ? o.invoice : o) as Record<string, unknown> | undefined;
  if (typeof inv !== "object" || inv === null) return undefined;
  const n = inv.number ?? inv.id;
  return typeof n === "string" ? n : undefined;
}

function invoiceRecord(raw: unknown): BackupRecord {
  const { invoice, annexBytes, coercedSlots } = parseInvoiceJSON(raw);
  return { kind: "invoice", invoice, annexBytes, coercedSlots };
}

/** Decode one JSONL line. Throws with a reason a user can read. */
function lineRecord(raw: unknown): BackupRecord {
  const parsed = BackupLineSchema.safeParse(raw);
  if (!parsed.success) throw new Error(formatIssues(parsed.error));
  const rec = parsed.data;
  if (rec.type === "profile") return { kind: "profile", profile: rec.profile };
  if (rec.type === "client") return { kind: "client", client: rec.client };
  if (rec.type === "template") {
    const { slots, coerced } = coerceSlots(rec.template.slots);
    return { kind: "template", template: { ...rec.template, slots }, coercedSlots: coerced };
  }
  return invoiceRecord(rec.invoice);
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

  /** Run one decoder, filing what it throws as an invalid record. */
  const collect = (raw: unknown, line: number, decode: (raw: unknown) => BackupRecord) => {
    try {
      records.push(decode(raw));
    } catch (err) {
      const label = labelOf(raw);
      invalid.push({
        line,
        ...(label !== undefined ? { label } : {}),
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // A file that parses whole is either a single-invoice export or a one-line
  // JSONL backup, and only the latter carries a `type`.
  let whole: unknown;
  let wholeParsed = false;
  try {
    whole = JSON.parse(trimmed);
    wholeParsed = true;
  } catch {
    // Not a single JSON document — it is (or should be) JSONL.
  }
  if (wholeParsed) {
    collect(whole, 1, isBackupLine(whole) ? lineRecord : invoiceRecord);
    return { records, invalid };
  }

  trimmed.split(/\r?\n/).forEach((lineText, i) => {
    if (lineText.trim() === "") return;
    let raw: unknown;
    try {
      raw = JSON.parse(lineText);
    } catch (err) {
      invalid.push({
        line: i + 1,
        reason: `Not valid JSON — ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }
    collect(raw, i + 1, lineRecord);
  });

  return { records, invalid };
}

/** A single invoice as pretty-printed JSON, annex bytes embedded as base64. */
export async function encodeInvoiceJSON(invoice: PortableInvoice): Promise<string> {
  return JSON.stringify(await invoiceToJSON(invoice), null, 2);
}

/**
 * The full local state as JSONL: the profile, then clients, saved template
 * presets, and invoices. Everything the user authored — a backup that left the
 * presets out restored to an app that had silently lost them.
 */
export async function encodeBackupJSONL(state: {
  profile?: Profile | undefined;
  clients: readonly Client[];
  templates: readonly Template[];
  invoices: readonly PortableInvoice[];
}): Promise<string> {
  const lines: string[] = [];
  if (state.profile) lines.push(JSON.stringify({ type: "profile", profile: state.profile }));
  for (const client of state.clients) {
    lines.push(JSON.stringify({ type: "client", client }));
  }
  for (const template of state.templates) {
    lines.push(JSON.stringify({ type: "template", template }));
  }
  for (const invoice of state.invoices) {
    lines.push(JSON.stringify({ type: "invoice", invoice: await invoiceToJSON(invoice) }));
  }
  return lines.join("\n");
}
