import "fake-indexeddb/auto";
import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import {
  AcronymTakenError,
  newId,
  newInvoice,
  SCHEMA_VERSION,
  type Client,
  type Invoice,
} from "@inevoice/core";
import { DexieAdapter } from "./dexie";
import {
  fingerprint,
  splitAnnexBytes,
  uniqueAcronyms,
  withIssueDate,
  type InvoiceRowV1,
} from "./migrations";

function clientRow(id: string, name: string, acronym: string, createdAt: string): Client {
  return { id, name, acronym, createdAt };
}

function pdf(...bytes: number[]): Blob {
  return new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: "application/pdf" });
}

async function bytesOf(blob: Blob | undefined): Promise<number[]> {
  return blob ? [...new Uint8Array(await blob.arrayBuffer())] : [];
}

/** A v1 annex: bytes inline, and the letter that used to be stored with it. */
function v1Annex(id: string, letter: string, title: string, fileName: string, data: Blob) {
  return { id, letter, title, fileName, data };
}

/** An invoice row exactly as a schema-version-1 build wrote it. */
function rowV1(id: string, attachments: InvoiceRowV1["attachments"] = []): InvoiceRowV1 {
  return {
    schemaVersion: 1,
    id,
    status: "draft",
    language: "en",
    currency: "USD",
    number: "MM-001",
    issueDate: "2026-03-14",
    from: {},
    billTo: { name: "Kestrel Labs" },
    items: [{ id: "i1", title: "Work", qty: 1, unitPrice: 100, taxPct: 0, annexRefs: ["a1"] }],
    footer: {},
    slots: {
      header: "header/A",
      parties: "parties/A",
      items: "items/A",
      totals: "totals/A",
      footer: "footer/A",
    },
    attachments,
    createdAt: "2026-03-14T09:00:00.000Z",
    updatedAt: "2026-03-14T09:00:00.000Z",
  };
}

/** Create a database the way the v1 build declared it, and fill it. */
async function seedV1(name: string, fill: (db: Dexie) => Promise<void>): Promise<void> {
  const db = new Dexie(name);
  db.version(1).stores({
    invoices: "id, clientId, updatedAt",
    clients: "id, acronym",
    templates: "id",
    kv: "key",
  });
  await db.open();
  await fill(db);
  db.close();
}

describe("splitAnnexBytes (v1 → v2)", () => {
  it("moves the bytes off the row and drops the stored letter", async () => {
    const row = rowV1("inv", [
      v1Annex("a1", "A", "Survey", "survey.pdf", pdf(1, 2, 3)),
    ]);
    const { invoice, blobs } = splitAnnexBytes(row);

    expect(invoice.schemaVersion).toBe(SCHEMA_VERSION);
    expect(invoice.annexes).toEqual([
      { id: "a1", title: "Survey", fileName: "survey.pdf", sizeBytes: 3 },
    ]);
    expect("attachments" in invoice).toBe(false);
    expect(JSON.stringify(invoice)).not.toContain("letter");
    expect(blobs.map((b) => [b.invoiceId, b.annexId])).toEqual([["inv", "a1"]]);
    expect(await bytesOf(blobs[0]!.data)).toEqual([1, 2, 3]);
  });

  it("leaves everything else on the invoice as it was", () => {
    const { invoice } = splitAnnexBytes(rowV1("inv"));
    expect(invoice.number).toBe("MM-001");
    expect(invoice.items[0]!.annexRefs).toEqual(["a1"]);
    expect(invoice.annexes).toEqual([]);
  });
});

describe("withIssueDate (v2 → v3)", () => {
  it("leaves an invoice that has one alone", () => {
    const inv = newInvoice(undefined, { issueDate: "2026-03-14" });
    expect(withIssueDate(inv)).toBe(inv);
  });

  it("gives an invoice without one the day it was created", () => {
    const { issueDate: _none, ...rest } = newInvoice(undefined, {
      createdAt: "2026-02-03T10:20:30.000Z",
    });
    expect(withIssueDate(rest as Invoice).issueDate).toBe("2026-02-03");
  });
});

describe("uniqueAcronyms (v2 → v3)", () => {
  it("changes nothing when every acronym is already distinct and normalised", () => {
    expect(
      uniqueAcronyms([
        clientRow("1", "Acme Inc", "AI", "2026-01-01T00:00:00.000Z"),
        clientRow("2", "Zed Corp", "ZC", "2026-01-02T00:00:00.000Z"),
      ]),
    ).toEqual([]);
  });

  it("lets the oldest client keep a contested acronym and suffixes the rest", () => {
    const changed = uniqueAcronyms([
      clientRow("late", "Alpha Industries", "AI", "2026-03-01T00:00:00.000Z"),
      clientRow("first", "Acme Inc", "AI", "2026-01-01T00:00:00.000Z"),
      clientRow("mid", "Atlas Imports", "AI", "2026-02-01T00:00:00.000Z"),
    ]);
    expect(changed.map((c) => [c.id, c.acronym])).toEqual([
      ["mid", "AI2"],
      ["late", "AI3"],
    ]);
  });

  it("normalises case and whitespace, which can itself create a clash", () => {
    const changed = uniqueAcronyms([
      clientRow("1", "Acme Inc", "AI", "2026-01-01T00:00:00.000Z"),
      clientRow("2", "Alpha", " ai ", "2026-01-02T00:00:00.000Z"),
      clientRow("3", "Nameless", "", "2026-01-03T00:00:00.000Z"),
    ]);
    expect(changed.map((c) => [c.id, c.acronym])).toEqual([
      ["2", "AI2"],
      ["3", "INV"],
    ]);
  });
});

describe("opening a database written by a v1 build", () => {
  it("converts its invoices in place, so nothing has to be wiped", async () => {
    const name = `upgrade-${newId()}`;
    await seedV1(name, async (db) => {
      await db.table("invoices").bulkPut([
        rowV1("with-annexes", [
          v1Annex("a1", "A", "Survey", "survey.pdf", pdf(1, 2, 3)),
          v1Annex("a2", "B", "Timesheet", "ts.pdf", pdf(9)),
        ]),
        rowV1("plain"),
      ]);
      await db.table("kv").bulkPut([
        { key: "profile", value: { from: { name: "Me" }, footer: {} } },
        { key: "flag:templates-seeded", value: true },
      ]);
    });

    const store = new DexieAdapter(name);

    const converted = (await store.getInvoice("with-annexes"))!;
    expect(converted.schemaVersion).toBe(SCHEMA_VERSION);
    expect(converted.annexes.map((a) => [a.id, a.title, a.sizeBytes])).toEqual([
      ["a1", "Survey", 3],
      ["a2", "Timesheet", 1],
    ]);
    expect("attachments" in converted).toBe(false);

    const bytes = await store.getAnnexBytes("with-annexes");
    expect(await bytesOf(bytes.get("a1"))).toEqual([1, 2, 3]);
    expect(await bytesOf(bytes.get("a2"))).toEqual([9]);

    expect((await store.getInvoice("plain"))!.annexes).toEqual([]);
    expect((await store.getProfile())?.from.name).toBe("Me");

    // And the converted row is one the new build can keep saving.
    await store.putInvoice({ ...converted, number: "MM-002" });
    expect((await store.getInvoice("with-annexes"))?.number).toBe("MM-002");
    expect((await store.getAnnexBytes("with-annexes")).size).toBe(2);
  });
});

describe("opening an old database whose rows break the new constraints", () => {
  it("de-duplicates acronyms before the unique index is created", async () => {
    // Creating a unique index over duplicate values aborts the upgrade, and a
    // database that cannot upgrade cannot open at all.
    const name = `upgrade-${newId()}`;
    await seedV1(name, async (db) => {
      await db.table("clients").bulkPut([
        clientRow("first", "Acme Inc", "AI", "2026-01-01T00:00:00.000Z"),
        clientRow("second", "Alpha Industries", "AI", "2026-02-01T00:00:00.000Z"),
        clientRow("lower", "Zed Corp", "zc", "2026-03-01T00:00:00.000Z"),
      ]);
    });

    const store = new DexieAdapter(name);
    const byId = new Map((await store.listClients()).map((c) => [c.id, c.acronym]));
    expect(Object.fromEntries(byId)).toEqual({ first: "AI", second: "AI2", lower: "ZC" });

    // The index exists now: the constraint holds for every later write.
    await expect(
      store.putClient(clientRow("third", "Atlas Imports", "AI", "2026-04-01T00:00:00.000Z")),
    ).rejects.toBeInstanceOf(AcronymTakenError);
  });

  it("backfills a missing issue date from the day the invoice was created", async () => {
    const name = `upgrade-${newId()}`;
    await seedV1(name, async (db) => {
      const { issueDate: _none, ...undated } = rowV1("undated");
      await db.table("invoices").bulkPut([undated, rowV1("dated")]);
    });

    const store = new DexieAdapter(name);
    expect((await store.getInvoice("undated"))?.issueDate).toBe("2026-03-14");
    expect((await store.getInvoice("dated"))?.issueDate).toBe("2026-03-14");
  });
});

describe("fingerprint (what the move compares)", () => {
  const rows = () => ({
    invoices: [{ id: "x", number: "MM-001", total: 100 }],
    annexBlobs: [{ invoiceId: "x", annexId: "a", data: pdf(1, 2, 3) }],
  });

  it("is the same for the same rows read twice", () => {
    expect(fingerprint(rows())).toBe(fingerprint(rows()));
  });

  it("changes when one value changes, though the rows and keys do not", () => {
    const edited = rows();
    edited.invoices[0]!.number = "MM-002";
    expect(fingerprint(edited)).not.toBe(fingerprint(rows()));
  });

  it("changes when an annex's bytes change size, or type", () => {
    const resized = rows();
    resized.annexBlobs[0]!.data = pdf(1, 2, 3, 4);
    expect(fingerprint(resized)).not.toBe(fingerprint(rows()));
    const retyped = rows();
    retyped.annexBlobs[0]!.data = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    expect(fingerprint(retyped)).not.toBe(fingerprint(rows()));
  });

  it("changes when a row is added or removed", () => {
    const more = rows();
    more.invoices.push({ id: "y", number: "MM-003", total: 0 });
    expect(fingerprint(more)).not.toBe(fingerprint(rows()));
    expect(fingerprint({ ...rows(), invoices: [] })).not.toBe(fingerprint(rows()));
  });

  // What it cannot tell apart, as its doc says: none of these can differ
  // between two reads of the same stored rows.
  it("ignores table order, and sees JSON's view of a value", () => {
    const { invoices, annexBlobs } = rows();
    expect(fingerprint({ annexBlobs, invoices })).toBe(fingerprint({ invoices, annexBlobs }));
    const same = (a: unknown, b: unknown) => fingerprint({ t: [a] }) === fingerprint({ t: [b] });
    expect(same({ v: NaN }, { v: null })).toBe(true);
    expect(same({ v: undefined }, {})).toBe(true);
    expect(same({ v: new Date("2026-01-01T00:00:00.000Z") }, { v: "2026-01-01T00:00:00.000Z" })).toBe(true);
    expect(same({ v: new Map([["k", 1]]) }, { v: {} })).toBe(true);
    expect(same({ v: pdf(1, 2, 3) }, { v: pdf(7, 7, 7) })).toBe(true);
    expect(same({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
  });
});
