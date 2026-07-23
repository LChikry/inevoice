/** Integer minor units; scale = the invoice currency's ISO exponent. */
export type Money = number;

export type Lang = "en" | "fr";
export type SlotName = "header" | "parties" | "items" | "totals" | "footer";
/** Stable variant identifier, e.g. "header/A". Defined by @invoice-maker/templates. */
export type VariantId = string;

export interface Party {
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  website?: string;
}

export interface Client extends Party {
  id: string;
  name: string;
  /** Unique across clients; suggestions auto-disambiguate (MMC → MMC2). */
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
  /** Attachment ids this item cites (many-to-many). */
  annexRefs: string[];
}

export interface Attachment {
  id: string;
  /** 'A', 'B', … assigned by order, reassigned on delete/reorder. */
  letter: string;
  title: string;
  fileName: string;
  data: Blob;
}

export type TermsPreset = "receipt" | "net15" | "net30" | "net45";
export interface TermsChoice {
  preset?: TermsPreset;
  text?: string;
}

export interface Discount {
  kind: "pct" | "fixed";
  /** pct: 0–100. fixed: Money in the invoice currency's minor units. */
  value: number;
}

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
  schemaVersion: 1;
  id: string;
  /** Unset = "Unregistered" group on Home. */
  clientId?: string;
  status: InvoiceStatus;
  language: Lang;
  /** ISO 4217 code. */
  currency: string;
  /** Editable; auto-suggested from acronym sequence. */
  number?: string;
  /** ISO date (YYYY-MM-DD). */
  issueDate?: string;
  dueDate?: string;
  terms?: TermsChoice;
  from: Party;
  billTo: Party;
  items: LineItem[];
  discount?: Discount;
  paid?: Money;
  footer: InvoiceFooter;
  /** The invoice's own snapshot; template presets copy into this. */
  slots: Record<SlotName, VariantId>;
  attachments: Attachment[];
  createdAt: string;
  updatedAt: string;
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
