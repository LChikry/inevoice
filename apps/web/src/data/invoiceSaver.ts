import type { Invoice } from "@invoice-maker/core";
import { createAutosaver } from "@invoice-maker/storage";
import { queryClient } from "./client";
import { keys } from "./keys";
import { storage } from "./storage";

/**
 * The editor's autosaver, plus the write-through that keeps the cache honest.
 *
 * It lives here rather than in `useInvoiceEditor` for one reason: after M11
 * nothing outside `data/` may touch `StorageAdapter` (invariant #2), and the
 * autosaver's whole job is to call it. The editor still owns its immer draft —
 * this only owns persistence.
 *
 * On each successful save the invoice is written straight into both cache
 * entries that hold it, so navigating back to Home shows the edit without a
 * refetch (decision #4).
 */

function writeThrough(invoice: Invoice): void {
  queryClient.setQueryData(keys.invoice(invoice.id), invoice);
  queryClient.setQueryData<Invoice[]>(keys.invoices(), (prev) => {
    if (!prev) return prev;
    const next = prev.some((i) => i.id === invoice.id)
      ? prev.map((i) => (i.id === invoice.id ? invoice : i))
      : [...prev, invoice];
    // listInvoices() is newest-first; an edit just changed updatedAt, so the
    // row has to move rather than be replaced in place.
    return next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });
}

export const invoiceSaver = createAutosaver<Invoice>(async (invoice) => {
  await storage.putInvoice(invoice);
  writeThrough(invoice);
}, 600);

/** The invoice the pending value belongs to, so a switch cannot drop it. */
let currentId: string | undefined;

/**
 * Queue a debounced save. Switching invoices flushes the previous one first:
 * the autosaver is trailing-edge, so scheduling a different invoice would
 * otherwise discard the pending edit to the one being left.
 */
export function scheduleSave(invoice: Invoice): void {
  if (currentId !== undefined && currentId !== invoice.id) void invoiceSaver.flush();
  currentId = invoice.id;
  invoiceSaver.schedule(invoice);
}

export async function flushSaves(): Promise<void> {
  await invoiceSaver.flush();
}
