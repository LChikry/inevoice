import type {
  BankDetails,
  Client,
  Invoice,
  InvoiceFooter,
  InvoiceTotals,
  LineItem,
  Party,
  Patch,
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

  // Each `patch*` takes a `Patch`: `undefined` clears an optional field, and a
  // required field cannot be cleared at all — the compiler refuses it.
  patch(p: Patch<Invoice>): void;
  patchParty(which: "from" | "billTo", p: Patch<Party>): void;
  patchFooter(p: Patch<InvoiceFooter>): void;
  patchBank(p: Patch<BankDetails>): void;
  addItem(): void;
  patchItem(id: string, p: Patch<LineItem>): void;
  removeItem(id: string): void;
  /** Applies preset↔due-date coupling. */
  setTerms(t: TermsChoice | undefined): void;

  /** Existing clients available to link from the BILL TO block. */
  clients: Client[];
  /** Link this invoice to a client: sets clientId and prefills BILL TO. */
  linkClient(clientId: string): void;
  /** Detach from a client without clearing the typed BILL TO. */
  unlinkClient(): void;

  /** Attach a PDF as the next annex; it takes the next letter by position. */
  addAnnex(file: { title: string; fileName: string; data: Blob }): void;
  retitleAnnex(id: string, title: string): void;
  /** Remove an annex and drop citations to it. */
  removeAnnex(id: string): void;
  /** Move an annex one slot up/down. */
  moveAnnex(id: string, dir: -1 | 1): void;
  /** Toggle whether an item cites an annex (many-to-many). */
  toggleCitation(itemId: string, annexId: string): void;

  /** Tax column visibility (hidden when every row is 0% unless forced). */
  showTax: boolean;
  setShowTax(v: boolean): void;
}

export type HtmlVariant = ComponentType<{ api: EditorApi }>;
