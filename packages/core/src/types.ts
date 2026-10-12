/** Integer minor units; scale = the invoice currency's ISO exponent. */
export type Money = number;

/**
 * The shape version of an invoice, on disk and in an export. Bumped to 2 when
 * annex bytes left the invoice record and letters stopped being stored. Other
 * versions are rejected with a clear message, not migrated (see ADR-0009).
 */
export const SCHEMA_VERSION = 2;

export type Lang = "en" | "fr";

/** The five slots, in render order. Both render paths iterate this. */
export const SLOT_ORDER = ["header", "parties", "items", "totals", "footer"] as const;
export type SlotName = (typeof SLOT_ORDER)[number];

/**
 * Stable variant identifiers. Owned by core rather than by
 * @invoice-maker/templates: these strings are persisted in IndexedDB and in JSON
 * exports, so they are part of the data model, and the schema needs the closed
 * set to validate an import. Adding a variant means adding it here first — the
 * two registries in @invoice-maker/templates are typed against this union and
 * will fail to compile until they implement it. See docs/adr/0003.
 */
export const VARIANT_IDS = [
  "header/A",
  "header/B",
  "parties/A",
  "parties/B",
  "items/A",
  "totals/A",
  "footer/A",
] as const;
export type VariantId = (typeof VARIANT_IDS)[number];

export interface Party {
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  website?: string;
}

export interface Client extends Party {
  id: string;
  /** Never empty. */
  name: string;
  /**
   * The client's invoice-number prefix. Stored normalised (`normalizeAcronym`:
   * trimmed, upper case, never empty) and **unique across clients** — storage
   * rejects a second client with the same one (`AcronymTakenError`).
   */
  acronym: string;
  createdAt: string;
}

export interface LineItem {
  id: string;
  title: string;
  description?: string;
  qty: number;
  unitPrice: Money;
  /** 0–100. */
  taxPct: number;
  /** Ids of the annexes this item cites (many-to-many). */
  annexRefs: string[];
}

/**
 * A PDF attached to an invoice — the part of it that lives on the invoice.
 *
 * Two things are deliberately absent. Its **letter** (A, B, …) is its position
 * in `Invoice.annexes`, see `annexLetter`. Its **bytes** are stored apart, keyed
 * by invoice and annex id, so that saving an invoice never rewrites a PDF; they
 * travel beside the invoice as `AnnexBytes` when something needs them.
 */
export interface Annex {
  id: string;
  title: string;
  fileName: string;
  /** Size of the PDF in bytes — a fact about the file, fixed when it is attached. */
  sizeBytes: number;
}

/** The PDF bytes of one invoice's annexes, keyed by annex id. */
export type AnnexBytes = ReadonlyMap<string, Blob>;

export type TermsPreset = "receipt" | "net15" | "net30" | "net45";

/**
 * Payment terms: one of the presets, or the user's own wording — never both and
 * never neither. (`text: ""` is "custom, nothing typed yet".) The `?: undefined`
 * halves only let code read `terms.preset` without narrowing first.
 */
export type TermsChoice =
  | { preset: TermsPreset; text?: undefined }
  | { text: string; preset?: undefined };

/** pct: 0–100. fixed: Money in the invoice currency's minor units, never negative. */
export type Discount = { kind: "pct"; value: number } | { kind: "fixed"; value: Money };

export interface BankDetails {
  accountName?: string;
  bankName?: string;
  iban?: string;
  rib?: string;
  swift?: string;
  accountNumber?: string;
}

export interface InvoiceFooter {
  note?: string;
  bank?: BankDetails;
  extra?: string;
}

export type InvoiceStatus = "draft" | "final";

export interface Invoice {
  schemaVersion: typeof SCHEMA_VERSION;
  id: string;
  /** Unset = "Unregistered" group on Home. */
  clientId?: string;
  status: InvoiceStatus;
  language: Lang;
  /** ISO 4217 code. */
  currency: string;
  /** Editable; auto-suggested from acronym sequence. */
  number?: string;
  /** ISO date (YYYY-MM-DD). Every invoice has one; `newInvoice` starts it at today. */
  issueDate: string;
  /** ISO date (YYYY-MM-DD). */
  dueDate?: string;
  terms?: TermsChoice;
  from: Party;
  billTo: Party;
  items: LineItem[];
  discount?: Discount;
  paid?: Money;
  /**
   * Force the Tax column/line visible even when every row is 0%. Absent means
   * "derive from the rows".
   */
  showTax?: boolean;
  footer: InvoiceFooter;
  /** The invoice's own snapshot; template presets copy into this. */
  slots: Record<SlotName, VariantId>;
  /** In order: an annex's letter is its position here. The bytes are not here. */
  annexes: Annex[];
  createdAt: string;
  updatedAt: string;
}

/**
 * An invoice together with the bytes of its annexes: everything needed to
 * render it to PDF, export it or import it. The unit that leaves or enters the
 * app, as opposed to the row that is stored.
 */
export interface PortableInvoice {
  invoice: Invoice;
  annexBytes: AnnexBytes;
}

export interface Profile {
  from: Party;
  footer: InvoiceFooter;
  defaultCurrency?: string;
  defaultLanguage?: Lang;
  defaultTerms?: TermsChoice;
}

/** A named preset of variant references, copied onto the invoice when applied. */
export interface Template {
  id: string;
  name: string;
  slots: Record<SlotName, VariantId>;
}
