import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { AnnexBytes, Client, Invoice, Profile, Template } from "@inevoice/core";
import type { SaveState } from "@inevoice/storage";
import { invoiceSaver, loadAnnexBytes } from "./invoiceSaver";
import { keys } from "./keys";
import { storage, storageState } from "./storage";
import type { StorageState } from "./storageState";

/**
 * Reads, shaped by the domain rather than by the cache.
 *
 * Views get `{ invoices, loading }`, never a `UseQueryResult` — so the cache
 * can be replaced without touching a view. Lists default to empty so no caller has to
 * handle `undefined`, and the one case that genuinely has three outcomes
 * (`useInvoice`) says so with a `notFound` flag instead of making callers
 * infer it from `data === undefined && !isLoading`.
 */

export function useInvoices(): { invoices: Invoice[]; loading: boolean } {
  const q = useQuery({ queryKey: keys.invoices(), queryFn: () => storage.listInvoices() });
  return { invoices: q.data ?? [], loading: q.isPending };
}

export function useInvoice(id: string): {
  invoice: Invoice | undefined;
  loading: boolean;
  notFound: boolean;
} {
  const q = useQuery({
    queryKey: keys.invoice(id),
    // `null`, not `undefined`: TanStack Query rejects an undefined result, and
    // "this invoice does not exist" is a real answer, not a failed fetch.
    queryFn: async () => (await storage.getInvoice(id)) ?? null,
  });
  return {
    invoice: q.data ?? undefined,
    loading: q.isPending,
    notFound: q.isSuccess && q.data === null,
  };
}

const NO_BYTES: AnnexBytes = new Map();

/**
 * The PDFs of an invoice's annexes, keyed by annex id — including one attached
 * a moment ago that no save has reached yet. Read apart from the invoice
 * because they are stored apart from it: listing or opening an invoice never
 * touches a PDF.
 */
export function useAnnexBytes(invoiceId: string): { annexBytes: AnnexBytes; loading: boolean } {
  const q = useQuery({
    queryKey: keys.annexBytes(invoiceId),
    queryFn: () => loadAnnexBytes(invoiceId),
  });
  return { annexBytes: q.data ?? NO_BYTES, loading: q.isPending };
}

export function useClients(): { clients: Client[]; loading: boolean } {
  const q = useQuery({ queryKey: keys.clients(), queryFn: () => storage.listClients() });
  return { clients: q.data ?? [], loading: q.isPending };
}

export function useProfile(): { profile: Profile | undefined; loading: boolean } {
  const q = useQuery({
    queryKey: keys.profile(),
    queryFn: async () => (await storage.getProfile()) ?? null,
  });
  return { profile: q.data ?? undefined, loading: q.isPending };
}

/**
 * The presets the user saved. The built-in ones are not here: they are code
 * (`BUILT_IN_PRESETS` in core), not stored state, so the data module has
 * nothing to say about them.
 */
export function useTemplates(): { templates: Template[]; loading: boolean } {
  const q = useQuery({ queryKey: keys.templates(), queryFn: () => storage.listTemplates() });
  return { templates: q.data ?? [], loading: q.isPending };
}

/**
 * Whether stored data can be used yet. Opening the database can mean moving
 * the data of an older build first, which can wait on another tab and can
 * fail; the first screen waits for "ready" and shows "blocked" or "failed"
 * instead of an app with nothing in it.
 */
export function useStorageState(): StorageState {
  return useSyncExternalStore(storageState.subscribe, storageState.get, storageState.get);
}

/**
 * The editor's save indicator. Not a query — the autosaver is the source of
 * truth and pushes, so this subscribes rather than polls.
 */
export function useSaveStatus(): SaveState {
  return useSyncExternalStore(
    invoiceSaver.subscribe,
    invoiceSaver.getState,
    invoiceSaver.getState,
  );
}
