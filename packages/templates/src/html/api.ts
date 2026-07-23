import type {
  BankDetails,
  Invoice,
  InvoiceFooter,
  InvoiceTotals,
  LineItem,
  Party,
  TermsChoice,
} from "@invoice-maker/core";
import type { ComponentType } from "react";

/**
 * Everything an HTML slot variant needs to render and edit the invoice.
 * Implemented by the web app; variants never touch storage directly.
 */
export interface EditorApi {
  invoice: Invoice;
  totals: InvoiceTotals;
  /** True when status is 'final' (soft lock) — variants render read-only. */
  locked: boolean;

  patch(p: Partial<Invoice>): void;
  patchParty(which: "from" | "billTo", p: Partial<Party>): void;
  patchFooter(p: Partial<InvoiceFooter>): void;
  patchBank(p: Partial<BankDetails>): void;
  addItem(): void;
  patchItem(id: string, p: Partial<LineItem>): void;
  removeItem(id: string): void;
  /** Applies preset↔due-date coupling. */
  setTerms(t: TermsChoice | undefined): void;

  /** Tax column visibility (hidden when every row is 0% unless forced). */
  showTax: boolean;
  setShowTax(v: boolean): void;
}

export type HtmlVariant = ComponentType<{ api: EditorApi }>;
