import {
  AcronymTakenError,
  type AnnexBytes,
  type Client,
  type Invoice,
  type Profile,
  type Template,
} from "@invoice-maker/core";
import { planAnnexBytes, type StorageAdapter } from "./adapter";

/** In-memory adapter for unit tests and non-browser environments. */
export class InMemoryAdapter implements StorageAdapter {
  private invoices = new Map<string, Invoice>();
  /** invoice id → annex id → bytes. */
  private annexBytes = new Map<string, Map<string, Blob>>();
  private clients = new Map<string, Client>();
  private templates = new Map<string, Template>();
  private profile: Profile | undefined;

  async getInvoice(id: string) {
    return this.invoices.get(id);
  }
  async putInvoice(invoice: Invoice, newAnnexBytes?: AnnexBytes) {
    const stored = this.annexBytes.get(invoice.id) ?? new Map<string, Blob>();
    // Planned before anything is touched, so a rejection writes nothing.
    const { put, remove } = planAnnexBytes(invoice, stored.keys(), newAnnexBytes);
    for (const id of remove) stored.delete(id);
    for (const [id, data] of put) stored.set(id, data);
    this.annexBytes.set(invoice.id, stored);
    this.invoices.set(invoice.id, invoice);
  }
  async deleteInvoice(id: string) {
    this.invoices.delete(id);
    this.annexBytes.delete(id);
  }
  async listInvoices() {
    return [...this.invoices.values()].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }
  async getAnnexBytes(invoiceId: string) {
    return new Map(this.annexBytes.get(invoiceId));
  }

  async getClient(id: string) {
    return this.clients.get(id);
  }
  async putClient(client: Client) {
    for (const other of this.clients.values()) {
      if (other.id !== client.id && other.acronym === client.acronym) {
        throw new AcronymTakenError(client.acronym);
      }
    }
    this.clients.set(client.id, client);
  }
  async deleteClient(id: string) {
    this.clients.delete(id);
  }
  async listClients() {
    return [...this.clients.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async getProfile() {
    return this.profile;
  }
  async setProfile(profile: Profile) {
    this.profile = profile;
  }

  async listTemplates() {
    return [...this.templates.values()];
  }
  async putTemplate(template: Template) {
    this.templates.set(template.id, template);
  }
  async deleteTemplate(id: string) {
    this.templates.delete(id);
  }

  async clearAll() {
    this.invoices.clear();
    this.annexBytes.clear();
    this.clients.clear();
    this.templates.clear();
    this.profile = undefined;
  }
}
