import { produce } from "immer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addAnnex,
  applyTerms,
  computeTotals,
  deriveAcronym,
  linkClient,
  moveAnnex,
  newAnnex,
  removeAnnex,
  retitleAnnex,
  showTaxColumn,
  toggleCitation,
  unlinkClient,
  type Invoice,
  type Party,
  type TermsChoice,
} from "@invoice-maker/core";
import type { EditorApi } from "@invoice-maker/templates";
import {
  flushInvoice,
  nextNumberFor,
  saveInvoice,
  stageAnnexBytes,
  useClients,
  useInvoice,
} from "../data";

/** Assign patch keys, deleting keys whose value is undefined. */
function assignPruned<T extends object>(target: T, patch: Partial<T>) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (target as Record<string, unknown>)[k];
    else (target as Record<string, unknown>)[k] = v;
  }
}

export const EDITOR_NOT_FOUND = Symbol("editor-not-found");

/**
 * The editor's working copy: a local immer draft that autosaves.
 *
 * The draft stays local rather than being read back from the cache on every
 * keystroke — an invoice is edited character by character, and round-tripping
 * a store per keystroke would be both slow and lossy. Persistence and the
 * write-through into the cache belong to the data module.
 *
 * What is left here is only the mapping from an editor gesture to a mutation.
 * The rules that keep an invoice internally consistent — citations never
 * dangling, a terms preset implying a due date —
 * live in `core/invoiceOps`, where they are testable without React.
 */
export function useInvoiceEditor(invoiceId: string): EditorApi | undefined | typeof EDITOR_NOT_FOUND {
  const { invoice: loaded, notFound } = useInvoice(invoiceId);
  const { clients } = useClients();

  // The draft carries the id it belongs to. Two effects — one clearing the
  // draft on an id change, one adopting when the record arrives — would race
  // whenever both ran in the same commit (a warm cache entry for the new id),
  // leaving the editor stuck on "Loading…". One piece of state cannot.
  const [draft, setDraft] = useState<{ id: string; invoice: Invoice }>();
  const current = draft?.id === invoiceId ? draft.invoice : undefined;
  const draftRef = useRef<Invoice>(undefined);
  draftRef.current = current;

  // Adopt the stored invoice once per id. Later updates to this cache entry are
  // our own write-throughs echoing back, and adopting those would fight the
  // typing that caused them.
  useEffect(() => {
    if (loaded) setDraft((prev) => (prev?.id === invoiceId ? prev : { id: invoiceId, invoice: loaded }));
  }, [loaded, invoiceId]);

  // Never lose the tail edit on tab close or on leaving the editor.
  useEffect(() => {
    const flush = () => void flushInvoice();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      void flushInvoice();
    };
  }, []);

  const update = useCallback((mutate: (draft: Invoice) => void) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = produce(prev.invoice, (d) => {
        mutate(d);
        d.updatedAt = new Date().toISOString();
      });
      saveInvoice(next);
      return { id: prev.id, invoice: next };
    });
  }, []);

  const suggestNumberFromName = useCallback(
    async (name: string) => {
      // Only ad-hoc (unregistered) invoices auto-suggest from the typed name;
      // client invoices already carry a number from the client's sequence.
      const cur = draftRef.current;
      if (!cur || cur.number || cur.clientId) return;
      const suggestion = await nextNumberFor(deriveAcronym(name));
      update((d) => {
        if (!d.number && !d.clientId) d.number = suggestion;
      });
    },
    [update],
  );

  return useMemo<EditorApi | undefined | typeof EDITOR_NOT_FOUND>(() => {
    if (notFound) return EDITOR_NOT_FOUND;
    if (!current) return undefined;
    const totals = computeTotals(current);

    return {
      invoice: current,
      totals,
      locked: current.status === "final",
      patch: (p) => update((d) => assignPruned(d, p)),
      patchParty: (which, p) => {
        update((d) => assignPruned(d[which], p));
        if (which === "billTo" && p.name) void suggestNumberFromName(p.name);
      },
      patchFooter: (p) => update((d) => assignPruned(d.footer, p)),
      patchBank: (p) =>
        update((d) => {
          d.footer.bank ??= {};
          assignPruned(d.footer.bank, p);
          if (Object.keys(d.footer.bank).length === 0) delete d.footer.bank;
        }),
      addItem: () =>
        update((d) => {
          d.items.push({
            id: crypto.randomUUID(),
            title: "",
            qty: 1,
            unitPrice: 0,
            taxPct: 0,
            annexRefs: [],
          });
        }),
      patchItem: (id, p) =>
        update((d) => {
          const item = d.items.find((i) => i.id === id);
          if (item) assignPruned(item, p);
        }),
      removeItem: (id) =>
        update((d) => {
          d.items = d.items.filter((i) => i.id !== id);
        }),
      setTerms: (terms: TermsChoice | undefined) => update((d) => applyTerms(d, terms)),
      clients,
      linkClient: (clientId) => {
        const client = clients.find((c) => c.id === clientId);
        if (!client) return;
        update((d) => linkClient(d, client));
      },
      unlinkClient: () => update(unlinkClient),
      addAnnex: (file) => {
        // The record goes on the invoice; the bytes wait in the data module
        // for the save that first lists it. Staged first, so no save can ever
        // see the annex without them — and minted out here, not inside the
        // updater, which React may run twice.
        const annex = newAnnex(file);
        stageAnnexBytes(current.id, annex.id, file.data);
        update((d) => addAnnex(d, annex));
      },
      retitleAnnex: (id, title) => update((d) => retitleAnnex(d, id, title)),
      removeAnnex: (id) => update((d) => removeAnnex(d, id)),
      moveAnnex: (id, dir) => update((d) => moveAnnex(d, id, dir)),
      toggleCitation: (itemId, annexId) => update((d) => toggleCitation(d, itemId, annexId)),
      // Persisted on the invoice (decision #13) rather than kept in component
      // state, so a forced Tax column survives a reload and an export. The rule
      // itself lives in core so the PDF cannot disagree with the editor.
      showTax: showTaxColumn(current, totals),
      setShowTax: (v: boolean) =>
        update((d) => {
          if (v) d.showTax = true;
          else delete d.showTax;
        }),
    };
  }, [current, notFound, clients, update, suggestNumberFromName]);
}

export type { Party };
