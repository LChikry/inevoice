import Dexie, { type EntityTable, type Table } from "dexie";
import {
  AcronymTakenError,
  type AnnexBytes,
  type Client,
  type Invoice,
  type Profile,
  type Template,
} from "@inevoice/core";
import { planAnnexBytes, type StorageAdapter } from "./adapter";
import {
  splitAnnexBytes,
  uniqueAcronyms,
  withIssueDate,
  type AnnexBlobRow,
} from "./migrations";

const PROFILE_KEY = "profile";

/** The app's database. */
const DATABASE_NAME = "inevoice";

class InvoiceDB extends Dexie {
  invoices!: EntityTable<Invoice, "id">;
  /** Annex PDFs, apart from the invoice row that lists them. */
  annexBlobs!: Table<AnnexBlobRow, [invoiceId: string, annexId: string]>;
  clients!: EntityTable<Client, "id">;
  templates!: EntityTable<Template, "id">;
  kv!: EntityTable<{ key: string; value: unknown }, "key">;

  constructor(name: string) {
    super(name);

    // v1: annex Blobs lived inline on the invoice record.
    this.version(1).stores({
      invoices: "id, clientId, updatedAt",
      clients: "id, acronym",
      templates: "id",
      kv: "key",
    });

    // v2: annex bytes get their own table. The key is compound on purpose — an
    // import duplicates a colliding invoice under a fresh id but keeps its
    // annex ids, so keying on the annex id alone would let the copy overwrite
    // the original's bytes, and deleting the copy would then take them with it.
    // The invoice id leads, so "this invoice's annexes" is a key-range read.
    this.version(2)
      .stores({ annexBlobs: "[invoiceId+annexId]" })
      .upgrade(async (tx) => {
        const invoices = tx.table("invoices");
        const blobs: AnnexBlobRow[] = [];
        for (const row of await invoices.toArray()) {
          const split = splitAnnexBytes(row);
          blobs.push(...split.blobs);
          await invoices.put(split.invoice);
        }
        await tx.table("annexBlobs").bulkPut(blobs);
        // Left behind by builds that stored the built-in presets as rows.
        await tx.table("kv").delete("flag:templates-seeded");
      });

    // v3: no schema change — make the rows fit the constraints v4 and the
    // domain now assume. It has to be its own version: Dexie creates a
    // version's indexes *before* running its upgrade, so de-duplicating
    // acronyms in the version that adds the unique index would be too late.
    this.version(3).upgrade(async (tx) => {
      const invoices = tx.table<Invoice, string>("invoices");
      await invoices.bulkPut((await invoices.toArray()).map(withIssueDate));
      const clients = tx.table<Client, string>("clients");
      await clients.bulkPut(uniqueAcronyms(await clients.toArray()));
    });

    // v4: acronyms are unique, and the database says so.
    this.version(4).stores({ clients: "id, &acronym" });
  }
}

export class DexieAdapter implements StorageAdapter {
  private db: InvoiceDB;

  constructor(dbName = DATABASE_NAME) {
    this.db = new InvoiceDB(dbName);
  }

  /**
   * Opens the database now rather than on first use, so that a database that
   * cannot be opened is found before the first screen draws, not as an empty
   * Home. Idempotent; rejects with Dexie's error.
   */
  async open(): Promise<void> {
    await this.db.open();
  }

  /** Every stored annex of one invoice: a range over the compound key. */
  private annexBlobsOf(invoiceId: string) {
    return this.db.annexBlobs
      .where("[invoiceId+annexId]")
      .between([invoiceId, Dexie.minKey], [invoiceId, Dexie.maxKey]);
  }

  async getInvoice(id: string) {
    return this.db.invoices.get(id);
  }
  async putInvoice(invoice: Invoice, newAnnexBytes?: AnnexBytes) {
    await this.db.transaction("rw", this.db.invoices, this.db.annexBlobs, async () => {
      // Keys only: deciding what to write must not read a single PDF.
      const storedKeys = await this.annexBlobsOf(invoice.id).primaryKeys();
      const { put, remove } = planAnnexBytes(
        invoice,
        storedKeys.map(([, annexId]) => annexId),
        newAnnexBytes,
      );
      await this.db.annexBlobs.bulkDelete(remove.map((annexId) => [invoice.id, annexId]));
      await this.db.annexBlobs.bulkPut(
        put.map(([annexId, data]) => ({ invoiceId: invoice.id, annexId, data })),
      );
      await this.db.invoices.put(invoice);
    });
  }
  async deleteInvoice(id: string) {
    await this.db.transaction("rw", this.db.invoices, this.db.annexBlobs, async () => {
      await this.annexBlobsOf(id).delete();
      await this.db.invoices.delete(id);
    });
  }
  async listInvoices() {
    return this.db.invoices.orderBy("updatedAt").reverse().toArray();
  }
  async getAnnexBytes(invoiceId: string) {
    const rows = await this.annexBlobsOf(invoiceId).toArray();
    return new Map(rows.map((row) => [row.annexId, row.data]));
  }

  async getClient(id: string) {
    return this.db.clients.get(id);
  }
  async putClient(client: Client) {
    try {
      await this.db.clients.put(client);
    } catch (err) {
      // The unique index on `acronym` is the only constraint this table has.
      if (err instanceof Dexie.ConstraintError) throw new AcronymTakenError(client.acronym);
      throw err;
    }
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

  async clearAll() {
    await Promise.all([
      this.db.invoices.clear(),
      this.db.annexBlobs.clear(),
      this.db.clients.clear(),
      this.db.templates.clear(),
      this.db.kv.clear(),
    ]);
  }
}
