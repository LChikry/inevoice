import { produce } from "immer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeTotals,
  deriveAcronym,
  dueDateFromTerms,
  relabelAttachments,
  suggestNumber,
  todayISO,
  type Client,
  type Invoice,
  type Party,
  type TermsChoice,
} from "@invoice-maker/core";
import { createAutosaver } from "@invoice-maker/storage";
import type { EditorApi } from "@invoice-maker/templates";
import { storage } from "../data/storage";

/** Assign patch keys, deleting keys whose value is undefined. */
function assignPruned<T extends object>(target: T, patch: Partial<T>) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (target as Record<string, unknown>)[k];
    else (target as Record<string, unknown>)[k] = v;
  }
}

function partyFromClient(c: Client): Party {
  return {
    name: c.name,
    ...(c.email !== undefined ? { email: c.email } : {}),
    ...(c.phone !== undefined ? { phone: c.phone } : {}),
    ...(c.address !== undefined ? { address: c.address } : {}),
    ...(c.website !== undefined ? { website: c.website } : {}),
  };
}

export const EDITOR_NOT_FOUND = Symbol("editor-not-found");

export function useInvoiceEditor(invoiceId: string): EditorApi | undefined | typeof EDITOR_NOT_FOUND {
  const [invoice, setInvoice] = useState<Invoice>();
  const [clients, setClients] = useState<Client[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [showTaxManual, setShowTaxManual] = useState(false);
  const invoiceRef = useRef<Invoice>(undefined);
  invoiceRef.current = invoice;

  const autosaver = useMemo(
    () => createAutosaver<Invoice>((inv) => storage.putInvoice(inv), 600),
    [],
  );

  // Load the requested invoice + the client list for the BILL TO picker.
  useEffect(() => {
    let cancelled = false;
    setInvoice(undefined);
    setNotFound(false);
    (async () => {
      const [inv, cs] = await Promise.all([
        storage.getInvoice(invoiceId),
        storage.listClients(),
      ]);
      if (cancelled) return;
      setClients(cs);
      if (inv) setInvoice(inv);
      else setNotFound(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [invoiceId]);

  // Never lose the tail edit on tab close.
  useEffect(() => {
    const flush = () => void autosaver.flush();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      void autosaver.flush();
    };
  }, [autosaver]);

  const update = useCallback(
    (mutate: (draft: Invoice) => void) => {
      setInvoice((prev) => {
        if (!prev) return prev;
        const next = produce(prev, (draft) => {
          mutate(draft);
          draft.updatedAt = new Date().toISOString();
        });
        autosaver.schedule(next);
        return next;
      });
    },
    [autosaver],
  );

  const suggestNumberFromName = useCallback(
    async (name: string) => {
      // Only ad-hoc (unregistered) invoices auto-suggest from the typed name;
      // client invoices already carry a number from the client's sequence.
      const cur = invoiceRef.current;
      if (!cur || cur.number || cur.clientId) return;
      const invoices = await storage.listInvoices();
      const suggestion = suggestNumber(
        deriveAcronym(name),
        invoices.map((i) => i.number),
      );
      update((d) => {
        if (!d.number && !d.clientId) d.number = suggestion;
      });
    },
    [update],
  );

  return useMemo<EditorApi | undefined | typeof EDITOR_NOT_FOUND>(() => {
    if (notFound) return EDITOR_NOT_FOUND;
    if (!invoice) return undefined;
    const totals = computeTotals(invoice);
    const showTax = showTaxManual || totals.hasTax;

    return {
      invoice,
      totals,
      locked: invoice.status === "final",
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
      setTerms: (terms: TermsChoice | undefined) =>
        update((d) => {
          if (terms === undefined) delete d.terms;
          else {
            d.terms = terms;
            if (terms.preset) {
              d.dueDate = dueDateFromTerms(terms.preset, d.issueDate ?? todayISO());
            }
          }
        }),
      clients,
      linkClient: (clientId) => {
        const client = clients.find((c) => c.id === clientId);
        if (!client) return;
        update((d) => {
          d.clientId = client.id;
          d.billTo = partyFromClient(client);
        });
      },
      unlinkClient: () =>
        update((d) => {
          delete d.clientId;
        }),
      addAttachment: (a) =>
        update((d) => {
          d.attachments.push({
            id: crypto.randomUUID(),
            letter: "",
            title: a.title,
            fileName: a.fileName,
            data: a.data,
          });
          d.attachments = relabelAttachments(d.attachments);
        }),
      patchAttachment: (id, p) =>
        update((d) => {
          const a = d.attachments.find((x) => x.id === id);
          if (a && p.title !== undefined) a.title = p.title;
        }),
      removeAttachment: (id) =>
        update((d) => {
          d.attachments = relabelAttachments(d.attachments.filter((a) => a.id !== id));
          for (const item of d.items) {
            item.annexRefs = item.annexRefs.filter((ref) => ref !== id);
          }
        }),
      moveAttachment: (id, dir) =>
        update((d) => {
          const i = d.attachments.findIndex((a) => a.id === id);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= d.attachments.length) return;
          const [moved] = d.attachments.splice(i, 1);
          d.attachments.splice(j, 0, moved!);
          d.attachments = relabelAttachments(d.attachments);
        }),
      toggleCitation: (itemId, attachmentId) =>
        update((d) => {
          const item = d.items.find((x) => x.id === itemId);
          if (!item) return;
          item.annexRefs = item.annexRefs.includes(attachmentId)
            ? item.annexRefs.filter((ref) => ref !== attachmentId)
            : [...item.annexRefs, attachmentId];
        }),
      showTax,
      setShowTax: setShowTaxManual,
    };
  }, [invoice, notFound, clients, showTaxManual, update, suggestNumberFromName]);
}

export type { Party };
