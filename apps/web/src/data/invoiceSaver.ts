import type { Invoice } from "@invoice-maker/core";
import { createAnnexStaging, createAutosaver } from "@invoice-maker/storage";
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

// ── annex bytes waiting for their invoice ───────────────────────────────────

/**
 * Storage accepts annex bytes only together with the invoice that lists them
 * (ADR-0009), and saves are debounced — so a newly attached PDF waits here
 * until the save that first lists it. When it has been written, and when it is
 * no longer wanted, is `AnnexStaging`'s rule, not this file's.
 */
const staging = createAnnexStaging();

/**
 * Hold a newly attached annex's bytes until the invoice that lists it is
 * saved. Call it *before* adding the annex to the invoice.
 */
export function stageAnnexBytes(invoiceId: string, annexId: string, data: Blob): void {
  staging.stage(invoiceId, annexId, data);
  void queryClient.invalidateQueries({ queryKey: keys.annexBytes(invoiceId) });
}

/**
 * An invoice's annex PDFs: what is stored, plus whatever is still staged.
 * The staged ones are read first — a save committing mid-read moves bytes from
 * staged to stored, and taking the snapshot afterwards could miss them in both.
 */
export async function loadAnnexBytes(invoiceId: string): Promise<Map<string, Blob>> {
  const pending = staging.pending(invoiceId);
  const stored = await storage.getAnnexBytes(invoiceId);
  return new Map([...stored, ...pending]);
}

/** The invoice is gone: nothing staged for it will ever be wanted. */
export function forgetInvoice(invoiceId: string): void {
  staging.forget(invoiceId);
}

// ── the saver ───────────────────────────────────────────────────────────────

export const invoiceSaver = createAutosaver<Invoice>(async (invoice) => {
  await staging.save(invoice, (newAnnexBytes) => storage.putInvoice(invoice, newAnnexBytes));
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
  staging.scheduled(invoice);
  invoiceSaver.schedule(invoice);
}

export async function flushSaves(): Promise<void> {
  await invoiceSaver.flush();
}
