import {
  decodeBackup,
  deriveAcronym,
  disambiguateAcronym,
  encodeBackupJSONL,
  encodeInvoiceJSON,
  newId,
  newInvoice,
  nextNumberFor as nextNumberForAcronym,
  linkClient,
  planImport,
  unlinkClient,
  type Client,
  type ImportReport,
  type Invoice,
  type PortableInvoice,
  type Profile,
  type Template,
} from "@invoice-maker/core";
import { applyImportPlan, type ApplyOptions } from "./applier";
import { queryClient } from "./client";
import { downloadText } from "./download";
import { flushSaves, forgetInvoice, loadAnnexBytes, scheduleSave } from "./invoiceSaver";
import { keys } from "./keys";
import { storage } from "./storage";

/**
 * Commands — everything that changes stored state.
 *
 * Each one writes through the adapter and then invalidates what it touched.
 * Domain assembly (which records a new invoice needs, what deleting a client
 * does to its invoices) lives here rather than in `StorageAdapter`, which stays
 * a narrow CRUD port: every backend then gets the rules for free.
 */

function invalidate(...ks: ReadonlyArray<readonly unknown[]>): Promise<void> {
  return Promise.all(
    ks.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  ).then(() => undefined);
}

// ── invoices ────────────────────────────────────────────────────────────────

/** A fresh, unique acronym suggestion for a client name. */
export async function suggestClientAcronym(name: string, excludeId?: string): Promise<string> {
  const clients = await storage.listClients();
  const taken = clients.filter((c) => c.id !== excludeId).map((c) => c.acronym);
  return disambiguateAcronym(deriveAcronym(name), taken);
}

/** The next free number in an acronym's sequence, read off stored invoices. */
export async function nextNumberFor(acronym: string): Promise<string> {
  return nextNumberForAcronym(acronym, await storage.listInvoices());
}

/**
 * New invoice, prefilled from the profile and — when a client is given — from
 * that client, including the next number in its sequence.
 */
export async function createInvoice(clientId?: string): Promise<Invoice> {
  const [profile, client] = await Promise.all([
    storage.getProfile(),
    clientId ? storage.getClient(clientId) : undefined,
  ]);

  const invoice = newInvoice(profile);
  if (client) {
    linkClient(invoice, client);
    invoice.number = await nextNumberFor(client.acronym);
  }

  await storage.putInvoice(invoice);
  queryClient.setQueryData(keys.invoice(invoice.id), invoice);
  await invalidate(keys.invoices());
  return invoice;
}

/**
 * Persist an edit. Debounced and written through to the cache on success, so
 * the editor stays responsive and Home is already correct on navigate-back.
 * Use `flushInvoice` when you need it on disk now.
 */
export function saveInvoice(invoice: Invoice): void {
  scheduleSave(invoice);
}

export async function flushInvoice(): Promise<void> {
  await flushSaves();
}

/** Delete an invoice and the PDFs of its annexes. */
export async function deleteInvoice(id: string): Promise<void> {
  // An edit still inside its debounce would otherwise be written *after* the
  // delete — bringing the invoice back, or failing on annexes whose bytes are
  // gone. Let it land first, then remove what it wrote.
  await flushSaves();
  await storage.deleteInvoice(id);
  forgetInvoice(id);
  queryClient.removeQueries({ queryKey: keys.invoice(id) });
  queryClient.removeQueries({ queryKey: keys.annexBytes(id) });
  await invalidate(keys.invoices());
}

// ── clients ─────────────────────────────────────────────────────────────────

export async function createClient(name: string): Promise<Client> {
  const client: Client = {
    id: newId(),
    name: name.trim(),
    acronym: await suggestClientAcronym(name),
    createdAt: new Date().toISOString(),
  };
  await storage.putClient(client);
  await invalidate(keys.clients());
  return client;
}

/** Rejects with `AcronymTakenError` if another client already has the acronym. */
export async function saveClient(client: Client): Promise<void> {
  await storage.putClient(client);
  await invalidate(keys.clients());
}

/**
 * Delete a client and move its invoices to Unregistered rather than deleting
 * them with it — an invoice is a record of work done, and losing it because
 * the client was tidied up would be indefensible.
 */
export async function deleteClient(id: string): Promise<void> {
  const invoices = await storage.listInvoices();
  const owned = invoices.filter((i) => i.clientId === id);
  await Promise.all(
    owned.map((invoice) => {
      const detached = { ...invoice };
      unlinkClient(detached);
      return storage.putInvoice(detached);
    }),
  );
  await storage.deleteClient(id);
  await invalidate(keys.clients(), keys.invoices());
}

/** How many invoices `deleteClient` would move, for the confirmation prompt. */
export async function countClientInvoices(id: string): Promise<number> {
  const invoices = await storage.listInvoices();
  return invoices.filter((i) => i.clientId === id).length;
}

// ── profile & templates ─────────────────────────────────────────────────────

export async function saveProfile(profile: Profile): Promise<void> {
  await storage.setProfile(profile);
  await invalidate(keys.profile());
}

export async function saveTemplate(template: Template): Promise<void> {
  await storage.putTemplate(template);
  await invalidate(keys.templates());
}

export async function deleteTemplate(id: string): Promise<void> {
  await storage.deleteTemplate(id);
  await invalidate(keys.templates());
}

/**
 * Wipe the database and repopulate it. The dev fixture's one entry point.
 *
 * It exists so that seeding goes through the data module like everything else:
 * `StorageAdapter` stays reachable only from inside `data/` (invariant #2),
 * even for a dev-only path. Nothing in the UI reaches this.
 */
export async function replaceAllData(seed: {
  profile?: Profile;
  clients: readonly Client[];
  invoices: readonly PortableInvoice[];
}): Promise<void> {
  await storage.clearAll();
  if (seed.profile) await storage.setProfile(seed.profile);
  await Promise.all(seed.clients.map((c) => storage.putClient(c)));
  await Promise.all(seed.invoices.map((p) => storage.putInvoice(p.invoice, p.annexBytes)));
  queryClient.clear();
}

// ── import & export ─────────────────────────────────────────────────────────

export interface ExportedFileInfo {
  fileName: string;
  sizeBytes: number;
}

/** Download one invoice as JSON, its annex PDFs embedded as base64. */
export async function exportInvoiceJSON(invoice: Invoice): Promise<ExportedFileInfo> {
  const text = await encodeInvoiceJSON({
    invoice,
    annexBytes: await loadAnnexBytes(invoice.id),
  });
  const fileName = `INV ${invoice.number ?? invoice.id.slice(0, 8)}.json`;
  downloadText(fileName, text);
  return { fileName, sizeBytes: text.length };
}

/** Download everything the user authored — profile, clients, presets, invoices — as JSONL. */
export async function exportAllJSONL(): Promise<ExportedFileInfo> {
  const [profile, clients, templates, invoices] = await Promise.all([
    storage.getProfile(),
    storage.listClients(),
    storage.listTemplates(),
    storage.listInvoices(),
  ]);
  const text = await encodeBackupJSONL({
    profile,
    clients,
    templates,
    invoices: await Promise.all(
      invoices.map(async (invoice) => ({
        invoice,
        annexBytes: await storage.getAnnexBytes(invoice.id),
      })),
    ),
  });
  const fileName = `invoice-maker-backup-${new Date().toISOString().slice(0, 10)}.jsonl`;
  downloadText(fileName, text);
  return { fileName, sizeBytes: text.length };
}

/**
 * Import a `.json` or `.jsonl` backup: decode and validate everything up
 * front, then apply every valid record and report the rest. Throws only when
 * the file cannot be read at all.
 */
export async function importBackup(
  text: string,
  options: ApplyOptions = {},
): Promise<ImportReport> {
  const decoded = decodeBackup(text);
  const [invoices, clients, templates, profile] = await Promise.all([
    storage.listInvoices(),
    storage.listClients(),
    storage.listTemplates(),
    storage.getProfile(),
  ]);

  const plan = planImport(decoded, {
    invoiceIds: new Set(invoices.map((i) => i.id)),
    clientIds: new Set(clients.map((c) => c.id)),
    clientAcronyms: new Set(clients.map((c) => c.acronym)),
    templateIds: new Set(templates.map((t) => t.id)),
    hasProfile: profile !== undefined,
  });

  const report = await applyImportPlan(plan, options);
  await invalidate(keys.invoices(), keys.clients(), keys.templates(), keys.profile());
  return report;
}
