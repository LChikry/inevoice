import type {
  Attachment,
  BankDetails,
  Client,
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

  /** Existing clients available to link from the BILL TO block. */
  clients: Client[];
  /** Link this invoice to a client: sets clientId and prefills BILL TO. */
  linkClient(clientId: string): void;
  /** Detach from a client without clearing the typed BILL TO. */
  unlinkClient(): void;

  /** Append a PDF; letter is assigned from position. */
  addAttachment(a: { title: string; fileName: string; data: Blob }): void;
  patchAttachment(id: string, p: Partial<Pick<Attachment, "title">>): void;
  /** Remove an annex, relabel the rest, and drop citations to it. */
  removeAttachment(id: string): void;
  /** Move an annex one slot up/down; letters reassigned. */
  moveAttachment(id: string, dir: -1 | 1): void;
  /** Toggle whether an item cites an annex (many-to-many). */
  toggleCitation(itemId: string, attachmentId: string): void;

  /** Tax column visibility (hidden when every row is 0% unless forced). */
  showTax: boolean;
  setShowTax(v: boolean): void;
}

export type HtmlVariant = ComponentType<{ api: EditorApi }>;
