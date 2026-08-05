import type { Client, Invoice, Profile, Template } from "@invoice-maker/core";
import type { StorageAdapter } from "./adapter";

/** In-memory adapter for unit tests and non-browser environments. */
export class InMemoryAdapter implements StorageAdapter {
  private invoices = new Map<string, Invoice>();
  private clients = new Map<string, Client>();
  private templates = new Map<string, Template>();
  private profile: Profile | undefined;
  private flags = new Map<string, boolean>();

  async getInvoice(id: string) {
    return this.invoices.get(id);
  }
  async putInvoice(invoice: Invoice) {
    this.invoices.set(invoice.id, invoice);
  }
  async deleteInvoice(id: string) {
    this.invoices.delete(id);
  }
  async listInvoices() {
    return [...this.invoices.values()].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  async getClient(id: string) {
    return this.clients.get(id);
  }
  async putClient(client: Client) {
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

  async getFlag(key: string) {
    return this.flags.get(key) ?? false;
  }
  async setFlag(key: string, value: boolean) {
    this.flags.set(key, value);
  }

  async clearAll() {
    this.invoices.clear();
    this.clients.clear();
    this.templates.clear();
    this.flags.clear();
    this.profile = undefined;
  }
}
