import Dexie, { type EntityTable } from "dexie";
import type { Client, Invoice, Profile, Template } from "@invoice-maker/core";
import type { StorageAdapter } from "./adapter";

const PROFILE_KEY = "profile";

class InvoiceDB extends Dexie {
  invoices!: EntityTable<Invoice, "id">;
  clients!: EntityTable<Client, "id">;
  templates!: EntityTable<Template, "id">;
  kv!: EntityTable<{ key: string; value: unknown }, "key">;

  constructor(name: string) {
    super(name);
    // Attachment Blobs live inline on the invoice record (structured clone).
    this.version(1).stores({
      invoices: "id, clientId, updatedAt",
      clients: "id, acronym",
      templates: "id",
      kv: "key",
    });
  }
}

export class DexieAdapter implements StorageAdapter {
  private db: InvoiceDB;

  constructor(dbName = "invoice-maker") {
    this.db = new InvoiceDB(dbName);
  }

  async getInvoice(id: string) {
    return this.db.invoices.get(id);
  }
  async putInvoice(invoice: Invoice) {
    await this.db.invoices.put(invoice);
  }
  async deleteInvoice(id: string) {
    await this.db.invoices.delete(id);
  }
  async listInvoices() {
    return this.db.invoices.orderBy("updatedAt").reverse().toArray();
  }

  async getClient(id: string) {
    return this.db.clients.get(id);
  }
  async putClient(client: Client) {
    await this.db.clients.put(client);
  }
  async deleteClient(id: string) {
    await this.db.clients.delete(id);
  }
  async listClients() {
    const clients = await this.db.clients.toArray();
    return clients.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getProfile() {
    const row = await this.db.kv.get(PROFILE_KEY);
    return row?.value as Profile | undefined;
  }
  async setProfile(profile: Profile) {
    await this.db.kv.put({ key: PROFILE_KEY, value: profile });
  }

  async listTemplates() {
    return this.db.templates.toArray();
  }
  async putTemplate(template: Template) {
    await this.db.templates.put(template);
  }
  async deleteTemplate(id: string) {
    await this.db.templates.delete(id);
  }

  async getFlag(key: string) {
    const row = await this.db.kv.get(`flag:${key}`);
    return row?.value === true;
  }
  async setFlag(key: string, value: boolean) {
    await this.db.kv.put({ key: `flag:${key}`, value });
  }

  async clearAll() {
    await Promise.all([
      this.db.invoices.clear(),
      this.db.clients.clear(),
      this.db.templates.clear(),
      this.db.kv.clear(),
    ]);
  }
}
