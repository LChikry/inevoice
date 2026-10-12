import type { Client, Invoice, Profile, Template } from "@invoice-maker/core";

/**
 * The only storage surface apps may touch. Implementations: Dexie/IndexedDB
 * (web), in-memory (tests), SQLite/files (future Electron).
 */
export interface StorageAdapter {
  getInvoice(id: string): Promise<Invoice | undefined>;
  putInvoice(invoice: Invoice): Promise<void>;
  deleteInvoice(id: string): Promise<void>;
  /** Sorted by updatedAt, newest first. */
  listInvoices(): Promise<Invoice[]>;

  getClient(id: string): Promise<Client | undefined>;
  putClient(client: Client): Promise<void>;
  deleteClient(id: string): Promise<void>;
  /** Sorted by name, A→Z. */
  listClients(): Promise<Client[]>;

  getProfile(): Promise<Profile | undefined>;
  setProfile(profile: Profile): Promise<void>;

  listTemplates(): Promise<Template[]>;
  putTemplate(template: Template): Promise<void>;
  deleteTemplate(id: string): Promise<void>;

  /** Wipe everything (import-restore, tests). */
  clearAll(): Promise<void>;
}
