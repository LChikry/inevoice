import type { AnnexBytes, Invoice } from "@invoice-maker/core";

/**
 * Where a newly attached annex's bytes wait for the save that first lists it.
 *
 * `StorageAdapter.putInvoice` accepts annex bytes only together with the
 * invoice that lists them (ADR-0009), and the editor's saves are debounced and
 * can overlap an edit. So between "a file was picked" and "an invoice listing
 * it is on disk" the bytes have to live somewhere, and something has to decide
 * when they have been written and when they are no longer wanted. This is that
 * something — the companion to `createAutosaver`, and like it free of storage
 * and of React so that every interleaving can be tested.
 *
 * The rule it keeps: bytes stay staged until a save has **written** them, or
 * until the invoice has **listed and then dropped** their annex (attached, then
 * removed before any save caught it). Nothing else releases them — in
 * particular not an older save finishing in the meantime.
 */
export interface AnnexStaging {
  /** Hold an attached annex's bytes. Call it *before* the invoice lists the annex. */
  stage(invoiceId: string, annexId: string, data: Blob): void;

  /** A version of the invoice has been handed to the saver (debounced or not). */
  scheduled(invoice: Invoice): void;

  /**
   * Save one version: `write` receives the staged bytes that version needs.
   * They are released only if `write` resolves, so a retry offers them again.
   */
  save(invoice: Invoice, write: (newAnnexBytes: AnnexBytes) => Promise<void>): Promise<void>;

  /** What is staged for an invoice — for reads that must see unsaved annexes. */
  pending(invoiceId: string): Map<string, Blob>;

  /** The invoice is gone; nothing staged for it will ever be wanted. */
  forget(invoiceId: string): void;
}

interface Staged {
  data: Blob;
  /**
   * Has a version of the invoice that lists this annex reached the saver yet?
   * Until one has, "the newest version does not list it" means *not yet*, and
   * only afterwards does it mean *removed*.
   */
  listed: boolean;
}

export function createAnnexStaging(): AnnexStaging {
  /** invoice id → annex id → bytes. */
  const staged = new Map<string, Map<string, Staged>>();
  /** The newest version of each invoice handed to the saver. */
  const newest = new Map<string, Invoice>();

  function bytesFor(invoice: Invoice): Map<string, Blob> {
    const mine = staged.get(invoice.id);
    const out = new Map<string, Blob>();
    for (const { id } of invoice.annexes) {
      const entry = mine?.get(id);
      if (entry) out.set(id, entry.data);
    }
    return out;
  }

  /** `saved` is on disk, having written `written`. */
  function settle(saved: Invoice, written: AnnexBytes): void {
    // Judged against the newest version, not the one just saved: a save can
    // finish while a later edit that attaches an annex is still waiting.
    const latest = newest.get(saved.id) ?? saved;
    const mine = staged.get(saved.id);
    if (mine) {
      const wanted = new Set(latest.annexes.map((a) => a.id));
      for (const [annexId, entry] of [...mine]) {
        const removed = entry.listed && !wanted.has(annexId);
        if (written.has(annexId) || removed) mine.delete(annexId);
      }
      if (mine.size === 0) staged.delete(saved.id);
    }
    if (latest === saved) newest.delete(saved.id);
  }

  return {
    stage(invoiceId, annexId, data) {
      let mine = staged.get(invoiceId);
      if (!mine) staged.set(invoiceId, (mine = new Map()));
      mine.set(annexId, { data, listed: false });
    },

    scheduled(invoice) {
      newest.set(invoice.id, invoice);
      const mine = staged.get(invoice.id);
      if (!mine) return;
      for (const { id } of invoice.annexes) {
        const entry = mine.get(id);
        if (entry) entry.listed = true;
      }
    },

    async save(invoice, write) {
      // Collected per call, so a retry after a failed write offers them again.
      const fresh = bytesFor(invoice);
      await write(fresh);
      settle(invoice, fresh);
    },

    pending(invoiceId) {
      const mine = staged.get(invoiceId);
      return new Map([...(mine ?? [])].map(([annexId, entry]) => [annexId, entry.data]));
    },

    forget(invoiceId) {
      staged.delete(invoiceId);
      newest.delete(invoiceId);
    },
  };
}
