import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { newId, newInvoice, type Client, type Template } from "@invoice-maker/core";
import type { StorageAdapter } from "./adapter";
import { DexieAdapter } from "./dexie";
import { InMemoryAdapter } from "./memory";

function client(name: string, acronym: string): Client {
  return { id: newId(), name, acronym, createdAt: new Date().toISOString() };
}

const factories: Array<[string, () => StorageAdapter]> = [
  ["InMemoryAdapter", () => new InMemoryAdapter()],
  ["DexieAdapter", () => new DexieAdapter(`test-${newId()}`)],
];

describe.each(factories)("%s contract", (_name, make) => {
  let store: StorageAdapter;

  beforeEach(() => {
    store = make();
  });

  it("round-trips invoices and lists newest first", async () => {
    const a = newInvoice(undefined, { updatedAt: "2026-01-01T00:00:00Z" });
    const b = newInvoice(undefined, { updatedAt: "2026-06-01T00:00:00Z" });
    await store.putInvoice(a);
    await store.putInvoice(b);

    expect((await store.getInvoice(a.id))?.id).toBe(a.id);
    expect((await store.listInvoices()).map((i) => i.id)).toEqual([b.id, a.id]);

    await store.deleteInvoice(a.id);
    expect(await store.getInvoice(a.id)).toBeUndefined();
    expect(await store.listInvoices()).toHaveLength(1);
  });

  it("updates on repeated put with same id", async () => {
    const inv = newInvoice();
    await store.putInvoice(inv);
    await store.putInvoice({ ...inv, number: "MMC-001" });
    expect((await store.getInvoice(inv.id))?.number).toBe("MMC-001");
    expect(await store.listInvoices()).toHaveLength(1);
  });

  it("preserves attachment Blobs on invoices", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70]);
    const inv = newInvoice(undefined, {
      attachments: [
        {
          id: "att",
          letter: "A",
          title: "Annex",
          fileName: "a.pdf",
          data: new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }),
        },
      ],
    });
    await store.putInvoice(inv);
    const restored = await store.getInvoice(inv.id);
    const out = new Uint8Array(await restored!.attachments[0]!.data.arrayBuffer());
    expect(out).toEqual(bytes);
  });

  it("round-trips clients sorted by name", async () => {
    const zed = client("Zed Corp", "ZC");
    const acme = client("Acme Inc", "AI");
    await store.putClient(zed);
    await store.putClient(acme);
    expect((await store.listClients()).map((c) => c.name)).toEqual([
      "Acme Inc",
      "Zed Corp",
    ]);
    await store.deleteClient(zed.id);
    expect(await store.getClient(zed.id)).toBeUndefined();
  });

  it("stores the profile", async () => {
    expect(await store.getProfile()).toBeUndefined();
    await store.setProfile({ from: { name: "Me" }, footer: {}, defaultCurrency: "MAD" });
    expect((await store.getProfile())?.defaultCurrency).toBe("MAD");
  });

  it("round-trips templates", async () => {
    const tpl: Template = {
      id: newId(),
      name: "Classic",
      slots: {
        header: "header/A",
        parties: "parties/A",
        items: "items/A",
        totals: "totals/A",
        footer: "footer/A",
      },
    };
    await store.putTemplate(tpl);
    expect(await store.listTemplates()).toHaveLength(1);
    await store.deleteTemplate(tpl.id);
    expect(await store.listTemplates()).toHaveLength(0);
  });

  it("clearAll wipes every store", async () => {
    await store.putInvoice(newInvoice());
    await store.putClient(client("A", "A"));
    await store.setProfile({ from: {}, footer: {} });
    await store.clearAll();
    expect(await store.listInvoices()).toHaveLength(0);
    expect(await store.listClients()).toHaveLength(0);
    expect(await store.getProfile()).toBeUndefined();
  });
});
