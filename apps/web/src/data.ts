import {
  deriveAcronym,
  disambiguateAcronym,
  newInvoice,
  suggestNumber,
  newId,
  type Client,
  type Invoice,
  type Party,
} from "@invoice-maker/core";
import { storage } from "./storage";

/** A fresh, unique acronym suggestion for a client name. */
export async function suggestClientAcronym(name: string, excludeId?: string): Promise<string> {
  const clients = await storage.listClients();
  const taken = clients.filter((c) => c.id !== excludeId).map((c) => c.acronym);
  return disambiguateAcronym(deriveAcronym(name), taken);
}

export async function createClient(name: string): Promise<Client> {
  const client: Client = {
    id: newId(),
    name: name.trim(),
    acronym: await suggestClientAcronym(name),
    createdAt: new Date().toISOString(),
  };
  await storage.putClient(client);
  return client;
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

/** Suggested next number for a client (or ad-hoc name), from stored invoices. */
export async function suggestNumberFor(acronym: string): Promise<string> {
  const invoices = await storage.listInvoices();
  return suggestNumber(acronym, invoices.map((i) => i.number));
}

/**
 * New invoice, prefilled from profile and (if given) a client. A client-based
 * invoice also gets a suggested number from the client's acronym sequence.
 */
export async function createInvoice(clientId?: string): Promise<Invoice> {
  const profile = await storage.getProfile();
  const client = clientId ? await storage.getClient(clientId) : undefined;

  const overrides: Partial<Invoice> = {};
  if (client) {
    overrides.clientId = client.id;
    overrides.billTo = partyFromClient(client);
    overrides.number = await suggestNumberFor(client.acronym);
  }

  const invoice = newInvoice(profile, overrides);
  await storage.putInvoice(invoice);
  return invoice;
}

/** Link an existing invoice to a client mid-edit: set clientId + prefill BILL TO. */
export function linkedToClient(invoice: Invoice, client: Client): Partial<Invoice> {
  return { clientId: client.id, billTo: partyFromClient(client) };
}
