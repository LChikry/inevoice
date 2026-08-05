import { produce } from "immer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addAttachment,
  applyTerms,
  computeTotals,
  deriveAcronym,
  linkClient,
  moveAttachment,
  removeAttachment,
  toggleCitation,
  unlinkClient,
  type Invoice,
  type Party,
  type TermsChoice,
} from "@invoice-maker/core";
import type { EditorApi } from "@invoice-maker/templates";
import { flushInvoice, nextNumberFor, saveInvoice, useClients, useInvoice } from "../data";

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
 * The rules that keep an invoice internally consistent — letters tracking
 * annex order, citations never dangling, a terms preset implying a due date —
 * live in `core/invoiceOps`, where they are testable without React.
 */
export function useInvoiceEditor(invoiceId: string): EditorApi | undefined | typeof EDITOR_NOT_FOUND {
  const { invoice: loaded, notFound } = useInvoice(invoiceId);
  const { clients } = useClients();

  const [draft, setDraft] = useState<Invoice>();
  const draftRef = useRef<Invoice>(undefined);
  draftRef.current = draft;

  // Adopt the stored invoice once. Later updates to this cache entry are our
  // own write-throughs echoing back, and adopting those would fight the typing
  // that caused them.
  useEffect(() => {
    setDraft(undefined);
  }, [invoiceId]);

  useEffect(() => {
    if (loaded && draftRef.current === undefined) setDraft(loaded);
  }, [loaded]);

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
      const next = produce(prev, (d) => {
        mutate(d);
        d.updatedAt = new Date().toISOString();
      });
      saveInvoice(next);
      return next;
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
    if (!draft) return undefined;
    const totals = computeTotals(draft);

    return {
      invoice: draft,
      totals,
      locked: draft.status === "final",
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
      addAttachment: (a) => update((d) => addAttachment(d, a)),
      patchAttachment: (id, p) =>
        update((d) => {
          const a = d.attachments.find((x) => x.id === id);
          if (a && p.title !== undefined) a.title = p.title;
        }),
      removeAttachment: (id) => update((d) => removeAttachment(d, id)),
      moveAttachment: (id, dir) => update((d) => moveAttachment(d, id, dir)),
      toggleCitation: (itemId, attachmentId) =>
        update((d) => toggleCitation(d, itemId, attachmentId)),
      // Persisted on the invoice (decision #13) rather than kept in component
      // state, so a forced Tax column survives a reload and an export.
      showTax: draft.showTax === true || totals.hasTax,
      setShowTax: (v: boolean) =>
        update((d) => {
          if (v) d.showTax = true;
          else delete d.showTax;
        }),
    };
  }, [draft, notFound, clients, update, suggestNumberFromName]);
}

export type { Party };
