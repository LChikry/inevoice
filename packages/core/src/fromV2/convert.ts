import { z } from "zod";
import { annexLetter } from "../annex";
import { DEFAULT_SLOTS } from "../defaults";
import { computeTotals as v2ComputeTotals } from "../money";
import { SLOT_ORDER, VARIANT_IDS, type SlotName } from "../types";
import {
  amountBoundProblem,
  BusinessSchema,
  ClientSchema,
  computeTotals,
  CURRENCY_EXPONENTS,
  DocumentSchema,
  IdSchema,
  PaymentSchema,
  PercentSchema,
  QuantitySchema,
  toScaled,
  type Asset,
  type AssetHash,
  type BankAccount,
  type Business,
  type Client,
  type ClockStamp,
  type Contact,
  type CurrencyCode,
  type DesignId,
  type Discount,
  type DraftDocument,
  type Id,
  type IsoDateTime,
  type Line,
  type PartySnapshot,
  type Payment,
  type Terms,
} from "../v3";

/**
 * **v2 → v3**: the records a v2 library becomes in the v3 model — the
 * database migration's conversion (task M3) and the v2 importer's (M5),
 * written once.
 *
 * Pure and total: rows in, records and a report out, for any input — a v2
 * database's rows are not trusted, so each is read with a schema first. It
 * never hashes or reads bytes: the caller hashes every annex's bytes (Web
 * Crypto is asynchronous) and passes the hash, the size and the bytes, which
 * come back beside the asset they make, untouched.
 *
 * **Nothing is lost silently.** Every v2 row becomes a v3 record whose
 * schema accepts it, or is in `report.skipped` with the reason; whatever a
 * converted row needed that v2 did not settle — a payment's date, a
 * currency's minor units, a design for an unknown layout — is in
 * `report.notes`. `report.rules` says, in words, what each v2 field becomes.
 * The v2 rows themselves are the caller's to keep: this function only reads.
 */

/** The v2 tables a conversion reads, as an IndexedDB database or an export holds them. */
export interface V2Rows<B> {
  /** The value stored under the `kv` key `"profile"`; `undefined` when there is none. */
  profile: unknown;
  clients: readonly unknown[];
  invoices: readonly unknown[];
  templates: readonly unknown[];
  /** Each annex's stored PDF, hashed: by invoice id, then annex id. */
  annexFiles: ReadonlyMap<string, ReadonlyMap<string, AnnexFile<B>>>;
}

/** An annex's bytes as the caller read them: their SHA-256, their length, the bytes themselves. */
export interface AnnexFile<B> {
  hash: AssetHash;
  size: number;
  bytes: B;
}

export interface ConversionOptions {
  /** The device the conversion runs on: every converted record's clock stamp names it. */
  deviceId: Id;
  /** When it runs: the time of what v2 kept no time for (the profile). */
  now: IsoDateTime;
  /** The id of the business the profile becomes. */
  businessId: Id;
  /**
   * The IANA time zone of the person converting (`Europe/Paris`): a payment's
   * date is the day, there, that the invoice was last saved. Absent: UTC.
   * One `Intl` does not know (or empty): UTC too, and each payment's note
   * says the zone was not recognised.
   */
  timeZone?: string;
}

export interface Converted<B> {
  /**
   * The profile's business, or an empty one with v2's defaults when there are
   * invoices to belong to it but no profile; none when there is neither —
   * nothing is made that nothing asked for.
   */
  businesses: Business[];
  clients: Client[];
  /** Drafts, every one (see `Provenance`). */
  documents: DraftDocument[];
  payments: Payment[];
  /** Each stored once, with the bytes of the first annex that had it. */
  assets: Array<{ asset: Asset; bytes: B }>;
  report: MigrationReport;
}

/** What a conversion did, for the user and for whoever redoes it. */
export interface MigrationReport {
  from: "v2";
  /** v2 rows read, by table (`annexes`: annex PDFs found). */
  read: { profile: number; clients: number; invoices: number; templates: number; annexes: number };
  /** v3 records made. */
  made: {
    businesses: number;
    clients: number;
    documents: number;
    payments: number;
    assets: number;
  };
  /** v2 data that became no v3 record, and why. The v2 rows keep it. */
  skipped: ReportEntry[];
  /** What a converted row needed that v2 did not settle, or that v3 holds otherwise. */
  notes: ReportEntry[];
  /** The rules every conversion applies, in words. */
  rules: string[];
}

export interface ReportEntry {
  table: "profile" | "clients" | "invoices" | "templates";
  /** The v2 row's id ("" when it has none, "profile" for the profile). */
  id: string;
  /** What a user would call it: a client's name, an invoice's number. */
  label: string;
  message: string;
}

/** The conversion's rules, as `report.rules` states them. */
export const CONVERSION_RULES: readonly string[] = [
  "Each v2 invoice becomes a v3 draft: v3 numbers a document only when it issues it, " +
    "and a v2 invoice has no stored PDF to be issued with. Its v2 number and status " +
    "(draft or final) are kept on it as provenance, which nothing reads as a v3 number.",
  "A paid amount becomes one payment. v2 kept no payment date, so it is dated the day " +
    "the invoice was last saved (in the converting device's time zone, else UTC) — the " +
    "last day it can have been entered — or its issue date when that is later.",
  "A line's tax rate becomes a VAT category with that rate: S (standard rate) above " +
    "0%, Z (zero rated) at 0%. Z says only what v2 printed, a rate of 0; exempt, reverse " +
    "charge and outside the scope of VAT each claim a reason v2 never recorded. Choose " +
    "another category before issuing where one applies.",
  'v2 lines have no unit: each gets C62 ("one"), the UN/ECE code for a plain count.',
  "Slots become the design they make up: header/A with parties/A is classic, header/B " +
    "with parties/B is columns, header/A with parties/B is classic-with-columns-parties, " +
    "header/B with parties/A is columns-with-classic-parties. An unknown variant takes " +
    "its slot's default, as v2 does.",
  "Annex PDFs become assets named by their SHA-256: the same file attached twice is " +
    "stored once. Annex ids and titles, and every citation, are kept.",
  "The profile becomes the business, with v2's defaults where it set none (USD, " +
    "English, the classic design, A4); it has no numbering code until one is chosen, " +
    "which issuing asks for. Client acronyms are not part of v3, whose numbering does " +
    "not involve the client: each one is noted, and its v2 row keeps it.",
  "Amounts in MGA and MRU are multiplied by 20: v2 counted fifths of the unit, v3 " +
    "counts hundredths.",
  "Every converted record carries a clock stamp from this device, at the last time v2 " +
    "kept for it: an invoice's updatedAt, a client's createdAt (v2 kept no later one), " +
    "and the conversion's own time for the profile, which kept none.",
  "Template presets stay in the v2 tables: v3 has no saved designs yet.",
];

/** Converts a v2 library. Never throws. */
export function convertV2<B>(rows: V2Rows<B>, options: ConversionOptions): Converted<B> {
  const skipped: ReportEntry[] = [];
  const notes: ReportEntry[] = [];
  const stamp = (iso: string): ClockStamp => ({
    hlc: { ms: Date.parse(iso), counter: 0 },
    deviceId: options.deviceId,
  });

  const business = convertProfile(rows.profile, options, stamp, skipped, notes);
  const needsBusiness = rows.profile !== undefined || listOf(rows.invoices).length > 0;
  if (rows.profile === undefined && needsBusiness) {
    notes.push({
      table: "profile",
      id: "profile",
      label: "Profile",
      message:
        "There was no profile: the invoices' business starts empty, " +
        "with v2's defaults (USD, English).",
    });
  }

  const clients: Client[] = [];
  const v2ClientIds = new Set<string>();
  for (const raw of listOf(rows.clients)) {
    const id = stringField(raw, "id");
    if (id !== "" && v2ClientIds.has(id)) {
      const label = stringField(raw, "name") || id;
      skipped.push({ table: "clients", id, label, message: SAME_ID });
      continue;
    }
    if (id !== "") v2ClientIds.add(id);
    const made = convertClient(raw, stamp);
    notes.push(...made.notes);
    if (made.ok) clients.push(made.client);
    else skipped.push(made.entry);
  }
  const clientIds = { converted: new Set(clients.map((c) => c.id)), read: v2ClientIds };

  const documents: DraftDocument[] = [];
  const payments: Payment[] = [];
  const assets = new Map<AssetHash, { asset: Asset; bytes: B }>();
  const paymentIds = new Set<Id>();
  let annexesFound = 0;
  const invoiceIds = new Set<string>();
  for (const raw of listOf(rows.invoices)) {
    const id = stringField(raw, "id");
    if (id !== "" && invoiceIds.has(id)) {
      const label = stringField(raw, "number") || id;
      skipped.push({ table: "invoices", id, label, message: SAME_ID });
      continue;
    }
    if (id !== "") invoiceIds.add(id);
    const made = convertInvoice(raw, rows.annexFiles, assets, business, clientIds, stamp, options);
    annexesFound += made.annexesFound;
    notes.push(...made.notes);
    if (!made.ok) {
      skipped.push(made.entry);
      continue;
    }
    documents.push(made.document);
    for (const a of made.assets) if (!assets.has(a.asset.hash)) assets.set(a.asset.hash, a);
    if (made.payment) {
      if (made.payment.ok && !paymentIds.has(made.payment.payment.id)) {
        paymentIds.add(made.payment.payment.id);
        payments.push(made.payment.payment);
        notes.push(made.payment.note);
      } else {
        const message = made.payment.ok
          ? `Its paid amount is not carried: payment id ${made.payment.payment.id} ` +
            "is another invoice's"
          : made.payment.message;
        skipped.push({ ...made.label, message });
      }
    }
    const changed = totalChanged(raw, made.document, payments);
    if (changed) notes.push({ ...made.label, message: changed });
  }

  for (const raw of listOf(rows.templates)) {
    const t = V2TemplateSchema.safeParse(raw);
    const id = t.success ? t.data.id : stringField(raw, "id");
    const label = t.success ? t.data.name : id;
    skipped.push({
      table: "templates",
      id,
      label,
      message:
        "Not converted: v3 has no saved designs yet (the design model is task P1's). " +
        "The preset stays in the v2 table.",
    });
  }

  return {
    businesses: needsBusiness ? [business] : [],
    clients,
    documents,
    payments,
    assets: [...assets.values()],
    report: {
      from: "v2",
      read: {
        profile: rows.profile === undefined ? 0 : 1,
        clients: listOf(rows.clients).length,
        invoices: listOf(rows.invoices).length,
        templates: listOf(rows.templates).length,
        annexes: annexesFound,
      },
      made: {
        businesses: needsBusiness ? 1 : 0,
        clients: clients.length,
        documents: documents.length,
        payments: payments.length,
        assets: assets.size,
      },
      skipped,
      notes,
      rules: [...CONVERSION_RULES],
    },
  };
}

// ---- reading v2 rows ----------------------------------------------------------
//
// v2's shapes as its database stores them, read leniently: a row is not
// skipped for a rule v3 does not keep (a range, an acronym's form), and a
// part that holds the wrong type, or a field no v2 build reads, is left out
// on its own and noted — never the row with it, and never without a word.
// `.optional()` rather than `.exactOptional()`, because a row read back from
// IndexedDB keeps a key whose value is `undefined`, which an editor's patch
// can leave behind.

/** What reading one v2 row left out: fields no v2 build reads, values of the wrong type. */
interface Leftovers {
  unknown: string[];
  wrongType: string[];
  /** Whatever else a reader had to say (terms it could only partly carry). */
  said: string[];
}

function leftovers(): Leftovers {
  return { unknown: [], wrongType: [], said: [] };
}

/** The notes a row's leftovers make, if any. */
function leftoverNotes(left: Leftovers): string[] {
  return [
    ...left.said,
    ...(left.unknown.length > 0
      ? [`Fields no v2 build reads were left behind: ${left.unknown.join(", ")}.`]
      : []),
    ...(left.wrongType.length > 0
      ? [`Values that are not what v2 stores were not carried: ${left.wrongType.join(", ")}.`]
      : []),
  ];
}

/** `key` under `path`: `from.vat`, or `vat` at the top. */
function under(path: string, key: string | number): string {
  return path === "" ? String(key) : `${path}.${key}`;
}

/** Keys of `raw` (an object) outside `known`, as paths under `path`. */
function unknownKeys(raw: unknown, known: readonly string[], path: string): string[] {
  if (!isObject(raw)) return [];
  return Object.keys(raw)
    .filter((k) => !known.includes(k))
    .map((k) => under(path, k));
}

const PARTY_KEYS = ["name", "email", "phone", "address", "website"] as const;
const BANK_KEYS = ["accountName", "bankName", "iban", "rib", "swift", "accountNumber"] as const;
const FOOTER_KEYS = ["note", "bank", "extra"] as const;
const TERMS_PRESETS = ["receipt", "net15", "net30", "net45"] as const;

type V2Party = Partial<Record<(typeof PARTY_KEYS)[number], string>>;
type V2Bank = Partial<Record<(typeof BANK_KEYS)[number], string>>;
interface V2Footer {
  note?: string;
  bank?: V2Bank;
  extra?: string;
}

/** The text fields `keys` of `raw`, each one that is text; the rest noted in `left`. */
function readText<K extends string>(
  raw: unknown,
  keys: readonly K[],
  path: string,
  left: Leftovers,
): Partial<Record<K, string>> {
  if (raw === undefined) return {};
  if (!isObject(raw) || Array.isArray(raw)) {
    left.wrongType.push(path);
    return {};
  }
  left.unknown.push(...unknownKeys(raw, keys, path));
  const out: Partial<Record<K, string>> = {};
  for (const k of keys) {
    const v = raw[k];
    if (v === undefined) continue;
    if (typeof v === "string") out[k] = v;
    else left.wrongType.push(under(path, k));
  }
  return out;
}

function readFooter(raw: unknown, path: string, left: Leftovers): V2Footer {
  if (raw === undefined) return {};
  if (!isObject(raw) || Array.isArray(raw)) {
    left.wrongType.push(path);
    return {};
  }
  left.unknown.push(...unknownKeys(raw, FOOTER_KEYS, path));
  const out: V2Footer = {};
  for (const k of ["note", "extra"] as const) {
    const v = raw[k];
    if (typeof v === "string") out[k] = v;
    else if (v !== undefined) left.wrongType.push(under(path, k));
  }
  if (raw["bank"] !== undefined)
    out.bank = readText(raw["bank"], BANK_KEYS, under(path, "bank"), left);
  return out;
}

/**
 * v2's terms: a preset or the user's text. A row may hold both (older builds
 * did): v2 printed the preset, so the preset is kept and the text noted. One
 * holding neither printed none, and none is carried.
 */
function readTerms(raw: unknown, path: string, left: Leftovers): Terms | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw) || Array.isArray(raw)) {
    left.wrongType.push(path);
    return undefined;
  }
  left.unknown.push(...unknownKeys(raw, ["preset", "text"], path));
  const preset = raw["preset"];
  const text = raw["text"];
  if ((TERMS_PRESETS as readonly unknown[]).includes(preset)) {
    if (typeof text === "string" && text !== "") {
      left.said.push(
        `Its ${path} named both the preset ${String(preset)} and the text "${text}": ` +
          "v2 printed the preset, which is kept; the text is not carried.",
      );
    }
    return { kind: "preset", preset: preset as (typeof TERMS_PRESETS)[number] };
  }
  if (preset !== undefined) left.wrongType.push(under(path, "preset"));
  if (typeof text === "string") return { kind: "custom", text };
  left.said.push(
    `Its ${path} named neither a preset nor text: v2 printed none, and none is carried.`,
  );
  return undefined;
}

const V2ClientSchema = z.object({
  id: z.string(),
  name: z.string(),
  acronym: z.string().optional(),
  createdAt: z.iso.datetime(),
});
const CLIENT_KEYS = ["id", "name", "acronym", "createdAt", ...PARTY_KEYS];

const V2TemplateSchema = z.object({ id: z.string(), name: z.string() });

const ITEM_KEYS = ["id", "title", "description", "qty", "unitPrice", "taxPct", "annexRefs"];
const ANNEX_KEYS = ["id", "title", "fileName", "sizeBytes"];

const V2InvoiceSchema = z.object({
  id: z.string(),
  clientId: z.string().optional(),
  status: z.enum(["draft", "final"]),
  language: z.enum(["en", "fr"]),
  currency: z.string(),
  number: z.string().optional(),
  issueDate: z.iso.date(),
  dueDate: z.iso.date().optional(),
  // Read on their own (`readText`, `readFooter`, `readTerms`), part by part.
  // Optional, as `z.unknown()` alone is not: zod 4 requires the key.
  terms: z.unknown().optional(),
  from: z.unknown().optional(),
  billTo: z.unknown().optional(),
  footer: z.unknown().optional(),
  items: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      description: z.string().optional(),
      qty: z.number(),
      unitPrice: z.number().int(),
      taxPct: z.number(),
      annexRefs: z.array(z.string()),
    }),
  ),
  discount: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("pct"), value: z.number() }),
      z.object({ kind: z.literal("fixed"), value: z.number().int() }),
    ])
    .optional(),
  paid: z.number().int().optional(),
  showTax: z.boolean().optional(),
  slots: z.record(z.string(), z.unknown()),
  annexes: z.array(z.object({ id: z.string(), title: z.string(), fileName: z.string() })),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

type V2Invoice = z.infer<typeof V2InvoiceSchema>;

const INVOICE_KEYS = [...Object.keys(V2InvoiceSchema.shape), "schemaVersion"];

const SAME_ID = "Another row has the same id: only the first is converted. The v2 row stays.";

function issuesOf(error: z.ZodError): string {
  return error.issues
    .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");
}

// ---- the profile --------------------------------------------------------------

function convertProfile(
  raw: unknown,
  options: ConversionOptions,
  stamp: (iso: string) => ClockStamp,
  skipped: ReportEntry[],
  notes: ReportEntry[],
): Business {
  const empty: Business = {
    id: options.businessId,
    legalName: "",
    address: { lines: [] },
    taxIds: [],
    bankAccounts: [],
    defaults: { currency: "USD", language: "en", designId: "classic", paperSize: "a4" },
    fiscalYearStart: { month: 1, day: 1 },
    numbering: { series: [] },
    createdAt: options.now,
    lastChange: stamp(options.now),
  };
  const entry = (message: string): ReportEntry => ({
    table: "profile",
    id: "profile",
    label: "Profile",
    message,
  });

  if (raw === undefined) return empty;
  if (!isObject(raw) || Array.isArray(raw)) {
    skipped.push(entry("The profile is not one v2 wrote: the business starts empty."));
    return empty;
  }
  // Part by part: a part the profile holds wrongly is left out, and noted,
  // and the rest still makes the business.
  const left = leftovers();
  left.unknown.push(
    ...unknownKeys(
      raw,
      ["from", "footer", "defaultCurrency", "defaultLanguage", "defaultTerms"],
      "",
    ),
  );
  const from = readText(raw["from"], PARTY_KEYS, "from", left);
  const footer = readFooter(raw["footer"], "footer", left);
  const terms = readTerms(raw["defaultTerms"], "defaultTerms", left);
  const rawCurrency = raw["defaultCurrency"];
  const rawLanguage = raw["defaultLanguage"];
  if (rawCurrency !== undefined && typeof rawCurrency !== "string")
    left.wrongType.push("defaultCurrency");
  const language = rawLanguage === "en" || rawLanguage === "fr" ? rawLanguage : "en";
  if (rawLanguage !== undefined && rawLanguage !== language) left.wrongType.push("defaultLanguage");
  for (const message of leftoverNotes(left)) notes.push(entry(message));
  const currency = isCurrency(rawCurrency) ? rawCurrency : "USD";
  if (typeof rawCurrency === "string" && currency !== rawCurrency) {
    notes.push(
      entry(`Its default currency ${rawCurrency} is not one v3 knows: new documents start in USD.`),
    );
  }
  const account = bankAccount(footer.bank, "saved");
  const address = savedAddress(from.address);
  const contact = savedContact(from);
  const website = nonBlank(from.website);
  const business: Business = {
    ...empty,
    legalName: from.name ?? "",
    address,
    ...(contact ? { contact } : {}),
    ...(website !== undefined ? { website } : {}),
    bankAccounts: account ? [account] : [],
    defaults: {
      ...empty.defaults,
      currency,
      language,
      ...(terms ? { terms } : {}),
      ...(account ? { bankAccountId: account.id } : {}),
      ...(footer.note !== undefined ? { thankYou: footer.note } : {}),
      ...(footer.extra !== undefined ? { footerText: footer.extra } : {}),
    },
  };
  const checked = BusinessSchema.safeParse(business);
  if (!checked.success) {
    skipped.push(
      entry(
        `The profile does not make a v3 business (${issuesOf(checked.error)}): ` +
          "the business starts empty.",
      ),
    );
    return empty;
  }
  return checked.data;
}

// ---- clients ------------------------------------------------------------------

function convertClient(
  raw: unknown,
  stamp: (iso: string) => ClockStamp,
):
  | { ok: true; client: Client; notes: ReportEntry[] }
  | { ok: false; entry: ReportEntry; notes: ReportEntry[] } {
  const id = stringField(raw, "id");
  const parsed = V2ClientSchema.safeParse(raw);
  if (!parsed.success) {
    const message = `Not a client v2 wrote: ${issuesOf(parsed.error)}`;
    return { ok: false, entry: { table: "clients", id, label: id, message }, notes: [] };
  }
  const c = parsed.data;
  const label = c.name || c.id;
  const refuse = (message: string) => ({
    ok: false as const,
    entry: { table: "clients" as const, id: c.id, label, message },
    notes: [],
  });
  if (!IdSchema.safeParse(c.id).success) return refuse(`Its id "${c.id}" cannot be a v3 id`);

  const left = leftovers();
  left.unknown.push(...unknownKeys(raw, CLIENT_KEYS, ""));
  const source = isObject(raw) ? raw : {};
  const fields = ["email", "phone", "address", "website"] as const;
  const party = readText(Object.fromEntries(fields.map((k) => [k, source[k]])), fields, "", left);
  const address = savedAddress(party.address);
  const contact = savedContact(party);
  const website = nonBlank(party.website);
  const client: Client = {
    id: c.id,
    name: c.name,
    addresses: address.lines.length > 0 ? [{ id: "address-1", address }] : [],
    contacts: contact ? [{ id: "contact-1", ...contact }] : [],
    taxIds: [],
    ...(website !== undefined ? { website } : {}),
    createdAt: c.createdAt,
    lastChange: stamp(c.createdAt),
  };
  const checked = ClientSchema.safeParse(client);
  if (!checked.success) return refuse(`v3 cannot hold it: ${issuesOf(checked.error)}`);
  const notes: ReportEntry[] = leftoverNotes(left).map((message) => ({
    table: "clients",
    id: c.id,
    label,
    message,
  }));
  if (c.acronym !== undefined && c.acronym !== "") {
    notes.push({
      table: "clients",
      id: c.id,
      label,
      message:
        `Its acronym ${c.acronym} is not carried: v3 numbers by series, not by client. ` +
        "The v2 row keeps it.",
    });
  }
  return { ok: true, client: checked.data, notes };
}

// ---- invoices -----------------------------------------------------------------

type Label = Pick<ReportEntry, "table" | "id" | "label">;

type InvoiceResult<B> = { annexesFound: number; notes: ReportEntry[] } & (
  | {
      ok: true;
      label: Label;
      document: DraftDocument;
      assets: Array<{ asset: Asset; bytes: B }>;
      payment?: { ok: true; payment: Payment; note: ReportEntry } | { ok: false; message: string };
    }
  | { ok: false; entry: ReportEntry }
);

function convertInvoice<B>(
  raw: unknown,
  annexFiles: V2Rows<B>["annexFiles"],
  stored: ReadonlyMap<AssetHash, { asset: Asset; bytes: B }>,
  business: Business,
  clientIds: { converted: ReadonlySet<string>; read: ReadonlySet<string> },
  stamp: (iso: string) => ClockStamp,
  options: ConversionOptions,
): InvoiceResult<B> {
  const rawId = stringField(raw, "id");
  const parsed = V2InvoiceSchema.safeParse(raw);
  if (!parsed.success) {
    const message = `Not an invoice v2 wrote: ${issuesOf(parsed.error)}`;
    return {
      ok: false,
      annexesFound: 0,
      notes: [],
      entry: { table: "invoices", id: rawId, label: rawId, message },
    };
  }
  const inv = parsed.data;
  const label: Label = { table: "invoices", id: inv.id, label: inv.number || inv.id };
  const notes: ReportEntry[] = [];
  const note = (message: string) => notes.push({ ...label, message });
  const problems: string[] = [];
  const files = annexFiles instanceof Map ? annexFiles.get(inv.id) : undefined;
  const annexesFound = inv.annexes.filter((a) => files?.get(a.id) !== undefined).length;
  const fail = (): InvoiceResult<B> => ({
    ok: false,
    annexesFound,
    notes: [],
    entry: { ...label, message: `v3 cannot hold it: ${problems.join("; ")}` },
  });

  if (!IdSchema.safeParse(inv.id).success) problems.push(`its id "${inv.id}" cannot be a v3 id`);
  if (!isCurrency(inv.currency)) problems.push(`its currency ${inv.currency} is not one v3 knows`);
  if (problems.length > 0) return fail();
  const currency = inv.currency as CurrencyCode;
  // v2 counted MGA and MRU in fifths (dinero.js's base 5); v3 in hundredths.
  const factor = currency === "MGA" || currency === "MRU" ? 20 : 1;
  if (factor !== 1)
    note(
      `Its amounts were in fifths of a unit, as v2 counted ${currency}: they are multiplied by 20.`,
    );

  // Every part v3 has no field for, at every depth, is noted (with the parts
  // read on their own below): a key no v2 build reads, a value of the wrong type.
  const left = leftovers();
  const source = raw as Record<string, unknown>;
  left.unknown.push(...unknownKeys(source, INVOICE_KEYS, ""));
  listOf(source["items"]).forEach((item, i) => {
    left.unknown.push(...unknownKeys(item, ITEM_KEYS, `items.${i}`));
  });
  listOf(source["annexes"]).forEach((annex, i) => {
    left.unknown.push(...unknownKeys(annex, ANNEX_KEYS, `annexes.${i}`));
  });
  left.unknown.push(...unknownKeys(source["discount"], ["kind", "value"], "discount"));
  left.unknown.push(...unknownKeys(inv.slots, SLOT_ORDER, "slots"));
  const from = readText(inv.from, PARTY_KEYS, "from", left);
  const billTo = readText(inv.billTo, PARTY_KEYS, "billTo", left);
  const footer = readFooter(inv.footer, "footer", left);
  const terms = readTerms(inv.terms, "terms", left);

  // Annexes first: a line cites only the ones that made it.
  const annexes: DraftDocument["annexes"] = [];
  const assets: Array<{ asset: Asset; bytes: B }> = [];
  for (const a of inv.annexes) {
    if (!IdSchema.safeParse(a.id).success) {
      problems.push(`annex id "${a.id}" cannot be a v3 id`);
      continue;
    }
    const name = a.title || a.fileName;
    const f = files?.get(a.id);
    if (f === undefined || !(f.size >= 1)) {
      note(
        `Annex "${name}" has ${f ? "an empty PDF" : "no stored PDF"}: ` +
          "it is left out, with its citations.",
      );
      continue;
    }
    const first = stored.get(f.hash) ?? assets.find((x) => x.asset.hash === f.hash);
    const originalName = nonBlank(a.fileName);
    if (first === undefined) {
      assets.push({
        asset: {
          hash: f.hash,
          mediaType: "application/pdf",
          size: f.size,
          ...(originalName ? { originalName } : {}),
        },
        bytes: f.bytes,
      });
    }
    let title = a.title;
    // v2 printed the file name of an untitled annex. Stored once, the bytes
    // keep the first file's name, so this one keeps the name v2 printed.
    if (
      first &&
      a.title.trim() === "" &&
      originalName &&
      first.asset.originalName !== originalName
    ) {
      title = a.fileName;
      note(
        `Annex "${a.fileName}" had no title and is the same file as ` +
          `"${first.asset.originalName ?? ""}": it is titled "${a.fileName}", as v2 printed it.`,
      );
    }
    annexes.push({ id: a.id, assetHash: f.hash, title });
  }
  // An annex's letter is its place in the list: with one left out, every one
  // after it prints a letter earlier than it did, and its citations with it.
  const moved = annexes.flatMap((a, now) => {
    const was = inv.annexes.findIndex((x) => x.id === a.id);
    return was === now ? [] : [`${annexLetter(was)} now prints as ${annexLetter(now)}`];
  });
  if (moved.length > 0) {
    note(`With annexes left out, the ones after move up a letter: ${moved.join(", ")}.`);
  }
  const attached = new Set(annexes.map((a) => a.id));
  const listed = new Set(inv.annexes.map((a) => a.id));

  const lines: Line[] = [];
  for (const [i, it] of inv.items.entries()) {
    const where = `line ${i + 1}`;
    if (!IdSchema.safeParse(it.id).success)
      problems.push(`${where}'s id "${it.id}" cannot be a v3 id`);
    const quantity = decimal(it.qty, QuantitySchema);
    if (quantity === undefined) {
      problems.push(
        `${where}'s quantity ${it.qty} is not one v3 holds (0 to 999999999, at most 6 decimals)`,
      );
    }
    const rate = decimal(it.taxPct, PercentSchema);
    if (rate === undefined) {
      problems.push(
        `${where}'s tax rate ${it.taxPct}% is not one v3 holds (0 to 100, at most 4 decimals)`,
      );
    }
    const citations = [...new Set(it.annexRefs.filter((ref) => attached.has(ref)))];
    const dangling = it.annexRefs.filter((ref) => !listed.has(ref));
    if (dangling.length > 0)
      note(
        `${where} cited annexes the invoice does not list, which v2 never printed: ` +
          `${dangling.join(", ")}.`,
      );
    if (quantity === undefined || rate === undefined) continue;
    lines.push({
      id: it.id,
      title: it.title,
      ...(it.description !== undefined ? { description: it.description } : {}),
      quantity,
      unit: "C62",
      unitPrice: it.unitPrice * factor,
      tax: { category: toScaled(rate).units > 0n ? "S" : "Z", rate },
      citations,
      custom: {},
    });
  }

  let discount: Discount | undefined;
  if (inv.discount?.kind === "pct") {
    const rate = decimal(inv.discount.value, PercentSchema);
    if (rate === undefined)
      problems.push(`the discount ${inv.discount.value}% is not one v3 holds`);
    else discount = { kind: "percent", rate };
  } else if (inv.discount?.kind === "fixed") {
    discount = { kind: "fixed", amount: inv.discount.value * factor };
  }

  const designId = designFor(inv.slots, note);
  const seller = snapshot(from);
  const hasBuyer = inv.clientId !== undefined || Object.values(billTo).some((v) => v !== undefined);
  let clientId = inv.clientId;
  if (clientId !== undefined && !IdSchema.safeParse(clientId).success) {
    note(`Its link to client "${clientId}" is dropped: that id cannot be a v3 id.`);
    clientId = undefined;
  } else if (clientId !== undefined && !clientIds.converted.has(clientId)) {
    // Kept: the link only groups documents by client, it is all v2 said of
    // whom the invoice was for, and the client may still arrive — converted
    // later (M5), or from another device. Until then a view shows the
    // invoice as the buyer it names.
    note(
      clientIds.read.has(clientId)
        ? `Its client ${clientId} was not converted (see the skipped clients): the link is ` +
            "kept, so the invoice groups with that client once it is."
        : `Its client ${clientId} is not in the v2 data: the link is kept as v2 had it, and ` +
            "until a client with that id exists, the invoice shows as the buyer it names.",
    );
  }
  const account = bankAccount(footer.bank, "draft");
  for (const message of leftoverNotes(left)) note(message);

  if (problems.length > 0) return fail();
  const document: DraftDocument = {
    id: inv.id,
    kind: "invoice",
    status: "draft",
    businessId: business.id,
    seller,
    ...(hasBuyer
      ? { buyer: { ...snapshot(billTo), ...(clientId !== undefined ? { clientId } : {}) } }
      : {}),
    issueDate: inv.issueDate,
    ...(inv.dueDate !== undefined ? { dueDate: inv.dueDate } : {}),
    currency,
    language: inv.language,
    ...(terms ? { terms } : {}),
    columns: [],
    lines,
    ...(discount ? { discount } : {}),
    ...(account ? { paymentAccount: account } : {}),
    ...(footer.note !== undefined ? { thankYou: footer.note } : {}),
    ...(footer.extra !== undefined ? { footerText: footer.extra } : {}),
    ...(inv.showTax === true ? { showTax: true as const } : {}),
    annexes,
    designId,
    paperSize: "a4",
    createdAt: inv.createdAt,
    lastChange: stamp(inv.updatedAt),
    provenance: {
      from: "v2",
      ...(inv.number !== undefined ? { number: inv.number } : {}),
      status: inv.status,
    },
  };
  const checked = DocumentSchema.safeParse(document);
  if (!checked.success) {
    problems.push(issuesOf(checked.error));
    return fail();
  }
  const converted = checked.data as DraftDocument;

  const result: InvoiceResult<B> = {
    ok: true,
    annexesFound,
    notes,
    label,
    document: converted,
    assets,
  };
  if (inv.paid !== undefined && inv.paid !== 0) {
    result.payment = paymentFor(inv, converted, factor, stamp, options.timeZone);
  }
  return result;
}

function paymentFor(
  inv: V2Invoice,
  doc: DraftDocument,
  factor: number,
  stamp: (iso: string) => ClockStamp,
  timeZone: string | undefined,
): { ok: true; payment: Payment; note: ReportEntry } | { ok: false; message: string } {
  const amount = (inv.paid ?? 0) * factor;
  // v2 kept no date. The day the invoice was last saved is the last day the
  // amount can have been entered; never before the invoice's issue date,
  // which a payment against it cannot precede.
  const saved = dayIn(inv.updatedAt, timeZone);
  const date = saved.day > inv.issueDate ? saved.day : inv.issueDate;
  const id = `${inv.id.slice(0, 59)}-paid`;
  const parsed = PaymentSchema.safeParse({
    id,
    documentId: inv.id,
    amount,
    date,
    lastChange: stamp(inv.updatedAt),
  });
  const shown = amountText(amount, doc.currency);
  if (!parsed.success)
    return {
      ok: false,
      message: `Its paid amount ${shown} is not carried: ${issuesOf(parsed.error)}`,
    };
  const over = amountBoundProblem(doc, [parsed.data]);
  if (over)
    return { ok: false, message: `Its paid amount ${shown} is not carried: ${over.message}` };
  return {
    ok: true,
    payment: parsed.data,
    note: {
      table: "invoices",
      id: inv.id,
      label: inv.number || inv.id,
      message:
        `Paid ${shown} becomes a payment dated ${date}: v2 kept no date for it. The invoice ` +
        `was last saved on ${saved.day} (${saved.zone})` +
        (date === saved.day ? "." : `, before its issue date, ${inv.issueDate}, which it takes.`),
    },
  };
}

/**
 * Says so when v3's totals of a converted invoice differ from v2's — the PDF
 * that was sent showed v2's. v3 is exact; v2 differs where its arithmetic was
 * not (MGA and MRU under a percentage or a fractional quantity, README
 * invariant 17). `undefined` when they agree.
 */
function totalChanged(
  raw: unknown,
  doc: DraftDocument,
  payments: readonly Payment[],
): string | undefined {
  const factor = doc.currency === "MGA" || doc.currency === "MRU" ? 20 : 1;
  let before: { total: number; balanceDue: number };
  try {
    before = v2ComputeTotals(raw as Parameters<typeof v2ComputeTotals>[0]);
  } catch {
    return undefined;
  }
  const after = computeTotals(doc, payments);
  const was = before.total * factor;
  if (was === after.total && before.balanceDue * factor === after.balanceDue) return undefined;
  return (
    `v2 showed a total of ${amountText(was, doc.currency)}; ` +
    `v3 computes ${amountText(after.total, doc.currency)}` +
    (factor !== 1 ? ` (v2's arithmetic in ${doc.currency} was not exact).` : ".")
  );
}

// ---- small conversions ----------------------------------------------------------

/** The v3 design a v2 invoice's slots make up; an unknown variant reads as its slot's default. */
function designFor(slots: Record<string, unknown>, note: (message: string) => void): DesignId {
  const known: ReadonlySet<string> = new Set(VARIANT_IDS);
  const variant = (slot: SlotName): string => {
    const value = slots[slot];
    if (typeof value === "string" && known.has(value)) return value;
    note(
      `Its ${slot} variant ${String(value)} is not one v2 knows: ` +
        `it takes the default, ${DEFAULT_SLOTS[slot]}.`,
    );
    return DEFAULT_SLOTS[slot];
  };
  const chosen = Object.fromEntries(SLOT_ORDER.map((slot) => [slot, variant(slot)])) as Record<
    SlotName,
    string
  >;
  const header = chosen.header === "header/B" ? "B" : "A";
  const parties = chosen.parties === "parties/B" ? "B" : "A";
  if (header === "A") return parties === "A" ? "classic" : "classic-with-columns-parties";
  return parties === "B" ? "columns" : "columns-with-classic-parties";
}

/** A party as a v2 invoice held it, as a v3 document's snapshot: every value as typed. */
function snapshot(p: V2Party): PartySnapshot {
  const contact: Contact = {
    ...(p.email !== undefined ? { email: p.email } : {}),
    ...(p.phone !== undefined ? { phone: p.phone } : {}),
  };
  return {
    name: p.name ?? "",
    // A typed address is its lines, blank ones too: what the page showed.
    address: { lines: p.address === undefined || p.address === "" ? [] : p.address.split(/\r?\n/) },
    taxIds: [],
    ...(Object.keys(contact).length > 0 ? { contact } : {}),
    ...(p.website !== undefined ? { website: p.website } : {}),
  };
}

/**
 * A saved record's address: its non-blank lines (a blank one says nothing on
 * a saved record, where v2's forms trimmed every field). No country: v2 had
 * none, and none is guessed from the text.
 */
function savedAddress(text: string | undefined): { lines: string[] } {
  return { lines: (text ?? "").split(/\r?\n/).filter((l) => l.trim() !== "") };
}

/** A saved record's contact: its non-blank email and phone, or none. */
function savedContact(p: V2Party): Contact | undefined {
  const email = nonBlank(p.email);
  const phone = nonBlank(p.phone);
  if (email === undefined && phone === undefined) return undefined;
  return { ...(email !== undefined ? { email } : {}), ...(phone !== undefined ? { phone } : {}) };
}

/**
 * v2's bank details as a v3 account (`bank-1`), every value as typed (an
 * IBAN keeps its spaces: issuing checks it), or none when no field holds
 * anything. On a saved record a blank field is dropped; on a document
 * (`draft`) it is kept, as the page showed it.
 */
function bankAccount(
  bank: V2Bank | undefined,
  strength: "saved" | "draft",
): BankAccount | undefined {
  if (bank === undefined) return undefined;
  const keep = (v: string | undefined) => (strength === "draft" ? v : nonBlank(v));
  const fields = {
    bankName: keep(bank.bankName),
    iban: keep(bank.iban),
    bic: keep(bank.swift),
    rib: keep(bank.rib),
    accountNumber: keep(bank.accountNumber),
  };
  const holder = keep(bank.accountName);
  const anything = [holder, ...Object.values(fields)].some(
    (v) => v !== undefined && v.trim() !== "",
  );
  if (!anything) return undefined;
  const account: BankAccount = { id: "bank-1", holder: holder ?? "" };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) (account as unknown as Record<string, string>)[key] = value;
  }
  return account;
}

/**
 * The calendar day of `iso` in `timeZone`, and how the note names the zone:
 * by `Intl`'s canonical name (`asia/tokyo` reads as `Asia/Tokyo`), or, for
 * a zone `Intl` refuses (unknown, empty), as refused — the day is then UTC's,
 * and the note says so rather than passing UTC off as the zone asked for.
 */
function dayIn(iso: string, timeZone: string | undefined): { day: string; zone: string } {
  const utc = iso.slice(0, 10);
  if (timeZone === undefined) return { day: utc, zone: "UTC" };
  try {
    const format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const parts = format.formatToParts(new Date(iso));
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const day = `${part("year")}-${part("month")}-${part("day")}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return { day, zone: format.resolvedOptions().timeZone };
  } catch {
    // A zone `Intl` does not know: refused below.
  }
  return {
    day: utc,
    zone: `UTC: the zone ${JSON.stringify(timeZone)} was not recognised; UTC was used`,
  };
}

/**
 * A JS number as the canonical decimal string that is exactly the number's
 * shortest spelling (`0.1` → `"0.1"`, `1e-7` → `"0.0000001"`), or
 * `undefined` when `schema` refuses it (too many digits, out of range).
 * Never rounds: a v2 quantity v3 cannot hold exactly is not converted.
 */
export function decimal(
  n: number,
  schema: { safeParse(v: unknown): { success: boolean } },
): string | undefined {
  const text = decimalOf(n);
  return text !== undefined && schema.safeParse(text).success ? text : undefined;
}

/** The canonical decimal string of a finite number's shortest round-trip spelling. */
export function decimalOf(n: number): string | undefined {
  if (typeof n !== "number" || !Number.isFinite(n)) return undefined;
  const s = String(n);
  const m = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s === "-0" ? "0" : s;
  const [, sign = "", int = "", frac = "", exp = "0"] = m;
  const digits = int + frac;
  const point = int.length + Number(exp);
  let whole: string;
  let fraction: string;
  if (point <= 0) {
    whole = "0";
    fraction = "0".repeat(-point) + digits;
  } else if (point >= digits.length) {
    whole = digits + "0".repeat(point - digits.length);
    fraction = "";
  } else {
    whole = digits.slice(0, point);
    fraction = digits.slice(point);
  }
  whole = whole.replace(/^0+(?=\d)/, "");
  fraction = fraction.replace(/0+$/, "");
  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

function isCurrency(code: unknown): code is CurrencyCode {
  return typeof code === "string" && Object.hasOwn(CURRENCY_EXPONENTS, code);
}

/** Minor units as a decimal amount and its code, `250000` in MAD → `2500.00 MAD`. */
function amountText(minor: number, currency: CurrencyCode): string {
  const exponent = CURRENCY_EXPONENTS[currency];
  const sign = minor < 0 ? "-" : "";
  const digits = String(Math.abs(minor)).padStart(exponent + 1, "0");
  const whole =
    exponent === 0 ? digits : `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
  return `${sign}${whole} ${currency}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function nonBlank(v: string | undefined): string | undefined {
  return v === undefined || v.trim() === "" ? undefined : v;
}

function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringField(value: unknown, key: string): string {
  if (typeof value !== "object" || value === null) return "";
  const v = (value as Record<string, unknown>)[key];
  return typeof v === "string" ? v : "";
}
