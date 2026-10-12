import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  AcronymTakenError,
  newId,
  newInvoice,
  type Annex,
  type Client,
  type Invoice,
  type Template,
} from "@invoice-maker/core";
import { MissingAnnexBytesError, type StorageAdapter } from "./adapter";
import { DexieAdapter } from "./dexie";
import { InMemoryAdapter } from "./memory";

function pdf(...bytes: number[]): Blob {
  return new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: "application/pdf" });
}

function annex(id: string): Annex {
  return { id, title: id, fileName: `${id}.pdf`, sizeBytes: 3 };
}

/** An invoice listing these annex ids — with no bytes anywhere yet. */
function listing(ids: string[], overrides: Partial<Invoice> = {}): Invoice {
  return newInvoice(undefined, { annexes: ids.map(annex), ...overrides });
}

async function bytesOf(blob: Blob | undefined): Promise<number[]> {
  return blob ? [...new Uint8Array(await blob.arrayBuffer())] : [];
}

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

  // The rule the port keeps: bytes are stored for an annex if and only if the
  // stored invoice lists it. Each case below is one way of trying to break it.
  describe("annex bytes", () => {
    it("stores bytes handed in with the invoice, and returns them by annex id", async () => {
      const inv = listing(["a", "b"]);
      await store.putInvoice(inv, new Map([["a", pdf(1, 2, 3)], ["b", pdf(4, 5, 6)]]));

      const bytes = await store.getAnnexBytes(inv.id);
      expect([...bytes.keys()].sort()).toEqual(["a", "b"]);
      expect(await bytesOf(bytes.get("a"))).toEqual([1, 2, 3]);
      expect(await bytesOf(bytes.get("b"))).toEqual([4, 5, 6]);
    });

    it("keeps no bytes on the invoice row itself", async () => {
      const inv = listing(["a"]);
      await store.putInvoice(inv, new Map([["a", pdf(1, 2, 3)]]));
      const row = (await store.getInvoice(inv.id))!;
      expect(row.annexes).toEqual([annex("a")]);
      expect(JSON.stringify(row)).not.toContain("data");
      expect((await store.listInvoices())[0]!.annexes).toEqual([annex("a")]);
    });

    it("leaves stored bytes alone when the invoice is saved again without them", async () => {
      // The autosave path: every later save passes no bytes at all.
      const inv = listing(["a"]);
      await store.putInvoice(inv, new Map([["a", pdf(1, 2, 3)]]));
      await store.putInvoice({ ...inv, number: "MM-001" });
      await store.putInvoice({ ...inv, number: "MM-002" });

      expect((await store.getInvoice(inv.id))?.number).toBe("MM-002");
      expect(await bytesOf((await store.getAnnexBytes(inv.id)).get("a"))).toEqual([1, 2, 3]);
    });

    it("drops the bytes of an annex the invoice no longer lists", async () => {
      const inv = listing(["a", "b"]);
      await store.putInvoice(inv, new Map([["a", pdf(1)], ["b", pdf(2)]]));
      await store.putInvoice({ ...inv, annexes: [annex("b")] });

      expect([...(await store.getAnnexBytes(inv.id)).keys()]).toEqual(["b"]);
    });

    it("rejects an invoice listing an annex with no bytes, and writes nothing", async () => {
      const inv = listing(["a"], { number: "BEFORE" });
      await store.putInvoice(inv, new Map([["a", pdf(1)]]));

      const dangling = { ...inv, number: "AFTER", annexes: [annex("a"), annex("ghost")] };
      await expect(store.putInvoice(dangling)).rejects.toBeInstanceOf(MissingAnnexBytesError);
      await expect(store.putInvoice(dangling)).rejects.toThrow(/"ghost"/);

      // Atomic: the earlier row and its bytes are exactly as they were.
      expect((await store.getInvoice(inv.id))?.number).toBe("BEFORE");
      expect([...(await store.getAnnexBytes(inv.id)).keys()]).toEqual(["a"]);
    });

    it("ignores bytes offered for an annex the invoice does not list", async () => {
      const inv = listing(["a"]);
      await store.putInvoice(inv, new Map([["a", pdf(1)], ["stray", pdf(9)]]));
      expect([...(await store.getAnnexBytes(inv.id)).keys()]).toEqual(["a"]);
    });

    it("replaces bytes when new ones are supplied for a stored annex", async () => {
      const inv = listing(["a"]);
      await store.putInvoice(inv, new Map([["a", pdf(1)]]));
      await store.putInvoice(inv, new Map([["a", pdf(7, 7)]]));
      expect(await bytesOf((await store.getAnnexBytes(inv.id)).get("a"))).toEqual([7, 7]);
    });

    it("deletes an invoice's bytes with the invoice", async () => {
      const inv = listing(["a"]);
      await store.putInvoice(inv, new Map([["a", pdf(1)]]));
      await store.deleteInvoice(inv.id);
      expect((await store.getAnnexBytes(inv.id)).size).toBe(0);
    });

    it("keeps two invoices' annexes apart even when the annex ids are the same", async () => {
      // What an import does to a colliding invoice: a copy under a fresh id,
      // with the same annex ids. Deleting the copy must not touch the original.
      const original = listing(["a"]);
      const copy = { ...original, id: newId() };
      await store.putInvoice(original, new Map([["a", pdf(1, 1)]]));
      await store.putInvoice(copy, new Map([["a", pdf(2, 2)]]));

      expect(await bytesOf((await store.getAnnexBytes(original.id)).get("a"))).toEqual([1, 1]);
      expect(await bytesOf((await store.getAnnexBytes(copy.id)).get("a"))).toEqual([2, 2]);

      await store.deleteInvoice(copy.id);
      expect(await bytesOf((await store.getAnnexBytes(original.id)).get("a"))).toEqual([1, 1]);
    });

    it("returns no bytes for an invoice it has never seen", async () => {
      expect((await store.getAnnexBytes("nope")).size).toBe(0);
    });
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

  describe("acronyms are unique across clients", () => {
    it("rejects a second client with an acronym that is taken", async () => {
      await store.putClient(client("Acme Inc", "AI"));
      const clash = client("Alpha Industries", "AI");

      await expect(store.putClient(clash)).rejects.toBeInstanceOf(AcronymTakenError);
      await expect(store.putClient(clash)).rejects.toThrow('Acronym "AI" is already used');
      expect((await store.listClients()).map((c) => c.name)).toEqual(["Acme Inc"]);
    });

    it("lets a client keep its own acronym when it is saved again", async () => {
      const acme = client("Acme Inc", "AI");
      await store.putClient(acme);
      await store.putClient({ ...acme, name: "Acme Incorporated" });
      expect((await store.getClient(acme.id))?.name).toBe("Acme Incorporated");
    });

    it("frees an acronym when its client changes it or is deleted", async () => {
      const acme = client("Acme Inc", "AI");
      const alpha = client("Alpha Industries", "ALP");
      await store.putClient(acme);
      await store.putClient(alpha);

      await store.putClient({ ...acme, acronym: "ACME" });
      await store.putClient({ ...alpha, acronym: "AI" });
      expect((await store.getClient(alpha.id))?.acronym).toBe("AI");

      await store.deleteClient(alpha.id);
      await store.putClient(client("Atlas Imports", "AI"));
      expect(await store.listClients()).toHaveLength(2);
    });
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
    const withAnnex = listing(["a"]);
    await store.putInvoice(withAnnex, new Map([["a", pdf(1)]]));
    await store.putInvoice(newInvoice());
    await store.putClient(client("A", "A"));
    await store.setProfile({ from: {}, footer: {} });
    await store.clearAll();
    expect(await store.listInvoices()).toHaveLength(0);
    expect((await store.getAnnexBytes(withAnnex.id)).size).toBe(0);
    expect(await store.listClients()).toHaveLength(0);
    expect(await store.getProfile()).toBeUndefined();
  });
});
