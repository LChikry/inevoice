import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { Client, Invoice, Profile, Template } from "@invoice-maker/core";
import type { SaveState } from "@invoice-maker/storage";
import { invoiceSaver } from "./invoiceSaver";
import { keys } from "./keys";
import { seedTemplatePresets } from "./presets";
import { storage } from "./storage";

/**
 * Reads, shaped by the domain rather than by the cache.
 *
 * Views get `{ invoices, loading }`, never a `UseQueryResult` — that is the
 * whole point of decision #3. Lists default to empty so no caller has to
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

export function useTemplates(): { templates: Template[]; loading: boolean } {
  const q = useQuery({
    queryKey: keys.templates(),
    // First-run seeding happens here rather than in the template dropdown, so
    // it runs once per database instead of once per menu render (F14).
    queryFn: async () => {
      await seedTemplatePresets();
      return storage.listTemplates();
    },
  });
  return { templates: q.data ?? [], loading: q.isPending };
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
