import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeTotals as v2Totals,
  newAnnex,
  newInvoice,
  partyFromClient,
  type Client,
  type Invoice,
  type LineItem,
  type Profile,
  type Template,
} from "@inevoice/core";
import { assetHash, computeTotals, DocumentSchema } from "@inevoice/core/v3";
import { DexieAdapter } from "../dexie";
import { bytesOf } from "./fixtures";
import { libraryDB, META_STORE, STORES } from "./database";
import { IndexedDbStorage } from "./indexeddb";
import { MigrationError } from "./migrate";

/**
 * The migration of today's data: a database written by a v2 build — at Dexie
 * v4, or older — opened by the v3 adapter, which converts every v2 row into
 * v3 records, keeps the v2 tables as they were, and does it once. Each case
 * builds its database the way the older build did; names are random so cases
 * cannot see each other.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const V2_TABLES = ["invoices", "annexBlobs", "clients", "templates", "kv"];

function pdf(...bytes: number[]): Blob {
  return new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, ...bytes]).buffer as ArrayBuffer], {
    type: "application/pdf",
  });
}

async function sha256(blob: Blob): Promise<string> {
  return assetHash(new Uint8Array(await blob.arrayBuffer()));
}

const SLOTS: Invoice["slots"] = {
  header: "header/A",
  parties: "parties/A",
  items: "items/A",
  totals: "totals/A",
  footer: "footer/A",
};

function item(id: string, partial: Partial<LineItem> = {}): LineItem {
  return { id, title: "Work", qty: 1, unitPrice: 10000, taxPct: 0, annexRefs: [], ...partial };
}

function invoice(id: string, partial: Partial<Invoice> = {}): Invoice {
  return {
    schemaVersion: 2,
    id,
    status: "draft",
    language: "en",
    currency: "MAD",
    issueDate: "2026-10-01",
    from: { name: "Kestrel Labs SARL", address: "Rabat, Morocco" },
    billTo: {},
    items: [],
    footer: {},
    slots: { ...SLOTS },
    annexes: [],
    createdAt: "2026-10-01T08:00:00.000Z",
    updatedAt: "2026-10-20T16:30:00.000Z",
    ...partial,
  };
}

/**
 * The worked example `__seedFixture()` seeds (apps/web/src/dev/fixture.ts),
 * made with core's own builders as the app makes it — `newInvoice` copies the
 * profile's seller, bank and terms (with the due date they set), `newAnnex`
 * names each annex — and written by today's build's adapter
 * (`seedWorkedExample`), so the rows are the ones the app stores. Invoice and
 * client ids are fixed so the cases can name them; annex ids are newAnnex's.
 */
function workedExample() {
  const profile: Profile = {
    from: {
      name: "Kestrel Labs SARL",
      email: "billing@kestrellabs.example",
      phone: "+212 5 37 00 00 00",
      address: "Rabat, Morocco",
    },
    footer: {
      bank: {
        accountName: "Kestrel Labs SARL",
        bankName: "Banque Populaire",
        iban: "MA64 0111 0000 0000 0000 0000 123",
        swift: "BCPOMAMC",
      },
    },
    defaultCurrency: "MAD",
    defaultLanguage: "en",
    defaultTerms: { preset: "net30" },
  };
  const acme: Client = {
    id: "c-acme",
    name: "Acme Industries",
    acronym: "AI",
    createdAt: "2026-01-04T00:00:00.000Z",
    email: "ap@acme.example",
    address: "Casablanca",
  };
  const lodz: Client = {
    id: "c-lodz",
    name: "Łódź Systems",
    acronym: "LS",
    createdAt: "2026-02-11T00:00:00.000Z",
    address: "Łódź, Poland",
  };
  const surveyData = pdf(1, 2, 3);
  const timesheetData = pdf(9, 9);
  const survey = newAnnex({
    title: "Łódź site survey",
    fileName: "site-survey.pdf",
    data: surveyData,
  });
  const timesheet = newAnnex({
    title: "Timesheet Q1",
    fileName: "timesheet-q1.pdf",
    data: timesheetData,
  });
  const items = Array.from({ length: 26 }, (_, i) =>
    item(`run-${i + 1}`, {
      title: `Instrumentation run ${String(i + 1).padStart(2, "0")}`,
      ...(i % 3 === 0 ? { description: "Includes calibration and on-site verification." } : {}),
      qty: 1 + (i % 4),
      unitPrice: 45000 + i * 1500,
      taxPct: i % 2 === 0 ? 20 : 0,
      annexRefs: i === 0 ? [survey.id] : i === 3 ? [survey.id, timesheet.id] : [],
    }),
  );
  const ls001 = newInvoice(profile, {
    id: "inv-ls001",
    clientId: lodz.id,
    number: "LS-001",
    billTo: partyFromClient(lodz),
    items,
    discount: { kind: "pct", value: 7.5 },
    paid: 250000,
    annexes: [survey, timesheet],
  });
  const credit = newInvoice(profile, {
    id: "inv-ai001",
    clientId: acme.id,
    number: "AI-001",
    billTo: partyFromClient(acme),
    items: [
      item("consult", { title: "Consulting, February", unitPrice: 320000, taxPct: 20 }),
      item("credit", { title: "Credit — cancelled workshop", unitPrice: -80000, taxPct: 20 }),
    ],
    discount: { kind: "fixed", value: 15000 },
    // The user removed the thank-you line here, and added a legal mention.
    footer: { ...profile.footer, note: "", extra: "SARL au capital de 10 000 MAD" },
  });
  const oneOff = newInvoice(profile, {
    id: "inv-wal001",
    number: "WAL-001",
    billTo: { name: "Walk-in Client" },
    status: "final",
    items: [item("calibration", { title: "One-off calibration", unitPrice: 60000 })],
    footer: { ...profile.footer, note: "Merci !" },
    showTax: true,
  });
  const template: Template = { id: "t1", name: "Mine", slots: { ...SLOTS, header: "header/B" } };
  return {
    profile,
    clients: [acme, lodz],
    invoices: [ls001, credit, oneOff],
    template,
    survey,
    timesheet,
    bytes: new Map([
      [
        ls001.id,
        new Map([
          [survey.id, surveyData],
          [timesheet.id, timesheetData],
        ]),
      ],
    ]),
  };
}

/** Writes `invoices` (and whatever else is given) through today's build's own adapter. */
async function seedThroughV2(
  name: string,
  data: {
    profile?: Profile;
    clients?: Client[];
    invoices?: Invoice[];
    bytes?: Map<string, Map<string, Blob>>;
    templates?: Template[];
  },
): Promise<void> {
  const v2 = new DexieAdapter(name);
  if (data.profile) await v2.setProfile(data.profile);
  for (const c of data.clients ?? []) await v2.putClient(c);
  for (const inv of data.invoices ?? [])
    await v2.putInvoice(inv, data.bytes?.get(inv.id) ?? new Map());
  for (const t of data.templates ?? []) await v2.putTemplate(t);
  // `DexieAdapter` has no close of its own (the app never needs one); its
  // database is reached here for that only.
  (await (v2 as unknown as { db(): Promise<Dexie> }).db()).close();
}

/** The worked example, saved as today's build saves it. */
async function seedWorkedExample(name: string) {
  const ex = workedExample();
  await seedThroughV2(name, { ...ex, templates: [ex.template] });
  return ex;
}

/** Create a database the way the v4 build created one, and fill it. */
async function seedV4(
  name: string,
  rows: Partial<Record<string, readonly unknown[]>>,
): Promise<void> {
  const db = new Dexie(name);
  db.version(4).stores({
    invoices: "id, clientId, updatedAt",
    annexBlobs: "[invoiceId+annexId]",
    clients: "id, &acronym",
    templates: "id",
    kv: "key",
  });
  await db.open();
  await db.transaction("rw", db.tables, async () => {
    for (const [table, list] of Object.entries(rows))
      await db.table(table).bulkAdd([...(list ?? [])]);
  });
  db.close();
}

/** Every row of every table, read without a schema (so nothing is created or upgraded). */
async function rowsIn(name: string): Promise<Record<string, unknown[]>> {
  const db = new Dexie(name);
  await db.open();
  const rows: Record<string, unknown[]> = {};
  for (const table of db.tables) rows[table.name] = await table.toArray();
  db.close();
  return rows;
}

const v2Of = (rows: Record<string, unknown[]>) =>
  Object.fromEntries(V2_TABLES.map((t) => [t, rows[t]]));
const v3Count = (rows: Record<string, unknown[]>) =>
  Object.values(STORES).reduce((n, store) => n + (rows[store]?.length ?? 0), 0);

const fresh = () => `v2db-${crypto.randomUUID()}`;

describe("opening a database written by today's build", () => {
  it("converts the worked example into v3 records, and the report says what it did", async () => {
    const name = fresh();
    const ex = await seedWorkedExample(name);

    // A fixed zone: the payment's date is a day there.
    const store = new IndexedDbStorage(name, { timeZone: "UTC" });
    const { migration } = await store.open();
    expect(migration.state).toBe("converted");
    const report = migration.state === "converted" ? migration.report : undefined;
    expect(report?.made).toEqual({
      businesses: 1,
      clients: 2,
      documents: 3,
      payments: 1,
      assets: 2,
    });
    expect(report?.skipped).toEqual([expect.objectContaining({ table: "templates", id: "t1" })]);

    const [business] = await store.listBusinesses();
    expect(business).toMatchObject({
      legalName: "Kestrel Labs SARL",
      address: { lines: ["Rabat, Morocco"] },
      contact: { email: "billing@kestrellabs.example", phone: "+212 5 37 00 00 00" },
      bankAccounts: [{ iban: "MA64 0111 0000 0000 0000 0000 123", bic: "BCPOMAMC" }],
      defaults: { currency: "MAD", terms: { kind: "preset", preset: "net30" } },
    });
    expect((await store.listClients()).map((c) => c.name)).toEqual([
      "Acme Industries",
      "Łódź Systems",
    ]);

    const docs = await store.listDocuments();
    expect(docs.map((d) => [d.id, d.status, d.provenance]).sort()).toEqual([
      ["inv-ai001", "draft", { from: "v2", number: "AI-001", status: "draft" }],
      ["inv-ls001", "draft", { from: "v2", number: "LS-001", status: "draft" }],
      ["inv-wal001", "draft", { from: "v2", number: "WAL-001", status: "final" }],
    ]);
    for (const d of docs) expect(DocumentSchema.safeParse(d).success).toBe(true);
    expect((await store.listDocuments({ clientId: "c-lodz" })).map((d) => d.id)).toEqual([
      "inv-ls001",
    ]);
    expect((await store.listDocuments({ clientId: null })).map((d) => d.id)).toEqual([
      "inv-wal001",
    ]);

    // What newInvoice copied from the profile, as the app saved it.
    const [v2ls, v2credit, v2oneOff] = ex.invoices;
    const ls = (await store.get("documents", "inv-ls001"))!;
    expect(ls).toMatchObject({
      issueDate: v2ls!.issueDate,
      dueDate: v2ls!.dueDate,
      terms: { kind: "preset", preset: "net30" },
      seller: {
        name: "Kestrel Labs SARL",
        contact: { email: "billing@kestrellabs.example", phone: "+212 5 37 00 00 00" },
      },
      buyer: { clientId: "c-lodz", name: "Łódź Systems", address: { lines: ["Łódź, Poland"] } },
      paymentAccount: { holder: "Kestrel Labs SARL", iban: "MA64 0111 0000 0000 0000 0000 123" },
    });
    expect(ls).not.toHaveProperty("thankYou");
    expect(ls.lines).toHaveLength(26);
    expect(ls.lines[3]!.citations).toEqual([ex.survey.id, ex.timesheet.id]);
    expect(ls.lines[1]!.unitPrice).toBe(46500);
    const payments = await store.listPayments("inv-ls001");
    const savedDay = v2ls!.updatedAt.slice(0, 10);
    const expectedDate = savedDay > v2ls!.issueDate ? savedDay : v2ls!.issueDate;
    expect(payments.map((p) => [p.amount, p.date])).toEqual([[250000, expectedDate]]);
    const credit = (await store.get("documents", "inv-ai001"))!;
    expect(credit.lines.map((l) => l.unitPrice)).toEqual([320000, -80000]);
    expect(credit).toMatchObject({ thankYou: "", footerText: "SARL au capital de 10 000 MAD" });
    const oneOff = (await store.get("documents", "inv-wal001"))!;
    expect(oneOff).toMatchObject({ thankYou: "Merci !", showTax: true });

    // Every total as v2 computed it — what the PDFs that were sent showed.
    for (const [v2, v3] of [
      [v2ls!, ls],
      [v2credit!, credit],
      [v2oneOff!, oneOff],
    ] as const) {
      const was = v2Totals(v2);
      const is = computeTotals(v3, await store.listPayments(v3.id));
      expect([is.total, is.paid, is.balanceDue], v2.id).toEqual([
        was.total,
        was.paid,
        was.balanceDue,
      ]);
    }

    // Annex bytes, stored by their hash, read back whole.
    const surveyData = ex.bytes.get("inv-ls001")!.get(ex.survey.id)!;
    const timesheetData = ex.bytes.get("inv-ls001")!.get(ex.timesheet.id)!;
    expect(ls.annexes.map((a) => a.assetHash)).toEqual([
      await sha256(surveyData),
      await sha256(timesheetData),
    ]);
    const stored = (await store.getAsset(ls.annexes[0]!.assetHash))!;
    expect(stored.asset).toMatchObject({
      mediaType: "application/pdf",
      size: 7,
      originalName: "site-survey.pdf",
    });
    expect(await bytesOf(stored.bytes)).toEqual(await bytesOf(surveyData));
    store.close();
  });

  it("keeps every v2 table as it was, so today's build still opens it and a conversion can be redone", async () => {
    const name = fresh();
    const ex = await seedWorkedExample(name);
    const before = v2Of(await rowsIn(name));

    const store = new IndexedDbStorage(name);
    await store.open();
    store.close();
    expect(v2Of(await rowsIn(name))).toEqual(before);

    const today = new DexieAdapter(name);
    expect((await today.listInvoices()).map((i) => i.id).sort()).toEqual([
      "inv-ai001",
      "inv-ls001",
      "inv-wal001",
    ]);
    expect(await bytesOf((await today.getAnnexBytes("inv-ls001")).get(ex.survey.id))).toEqual([
      0x25, 0x50, 0x44, 0x46, 1, 2, 3,
    ]);
  });

  it("converts once: the next open finds the record of it and reads the v2 tables no more", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const first = new IndexedDbStorage(name);
    const converted = await first.open();
    first.close();

    const next = new IndexedDbStorage(name);
    const again = await next.open();
    expect(again.migration.state).toBe("done");
    expect(again.migration.state === "done" && again.migration.report).toEqual(
      converted.migration.state === "converted" && converted.migration.report,
    );
    expect((await next.listDocuments()).length).toBe(3);
    expect((await next.listBusinesses()).length).toBe(1);
    next.close();
  });

  it("says when today's build saved to the v2 tables after the conversion: what it saved is not in v3", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const first = new IndexedDbStorage(name);
    await first.open();
    first.close();
    const unchanged = new IndexedDbStorage(name);
    expect((await unchanged.open()).migration).toMatchObject({ state: "done", v2Changed: false });
    unchanged.close();

    // A tab still running today's build saves an invoice.
    await new DexieAdapter(name).putInvoice(invoice("inv-later", { number: "LATER-1" }));

    const next = new IndexedDbStorage(name);
    expect((await next.open()).migration).toMatchObject({ state: "done", v2Changed: true });
    expect(await next.get("documents", "inv-later")).toBeUndefined();
    next.close();
  });

  it("can be redone: with its record and the v3 records gone, the next open converts again", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const first = new IndexedDbStorage(name);
    await first.open();
    first.close();

    const db = libraryDB(name);
    await db.transaction(
      "rw",
      [...Object.values(STORES), META_STORE, "v3_assetBytes"],
      async () => {
        for (const store of Object.values(STORES)) await db.table(store).clear();
        await db.table("v3_assetBytes").clear();
        await db.table(META_STORE).delete("migrated:v2");
      },
    );
    db.close();

    const next = new IndexedDbStorage(name);
    expect((await next.open()).migration.state).toBe("converted");
    expect((await next.listDocuments()).length).toBe(3);
    next.close();
  });
});

describe("a library the size of a real one", () => {
  // 150 copies of LS-001, each paid and with its two annexes: the migration
  // writes every document, then every payment, in one transaction — the
  // shape that once made the IndexedDB adapter's transaction commit early.
  it("converts whole in one open", { timeout: 60000 }, async () => {
    const name = fresh();
    const ex = await seedWorkedExample(name);
    const [ls001] = ex.invoices;
    const copies = Array.from({ length: 150 }, (_, i) => ({
      ...ls001!,
      id: `inv-copy-${i}`,
      number: `LS-${100 + i}`,
    }));
    const bytes = new Map(
      copies.map((c, i) => [
        c.id,
        new Map([
          [ex.survey.id, pdf(i % 7, 1)],
          [ex.timesheet.id, pdf(i % 7, 2)],
        ]),
      ]),
    );
    await seedThroughV2(name, { invoices: copies, bytes });
    const store = new IndexedDbStorage(name);
    const { migration } = await store.open();
    expect(migration.state === "converted" && migration.report.made).toEqual({
      businesses: 1,
      clients: 2,
      documents: 153,
      payments: 151,
      assets: 16,
    });
    expect((await store.listPayments("inv-copy-149")).map((p) => p.amount)).toEqual([250000]);
    store.close();
  });
});

describe("opening an empty database", () => {
  it("converts nothing, makes no business, and records that it is done", async () => {
    const name = fresh();
    await seedV4(name, {});
    const store = new IndexedDbStorage(name);
    const { migration } = await store.open();
    expect(migration.state).toBe("converted");
    expect(migration.state === "converted" && migration.report.made).toEqual({
      businesses: 0,
      clients: 0,
      documents: 0,
      payments: 0,
      assets: 0,
    });
    expect(await store.listBusinesses()).toEqual([]);
    store.close();
    const next = new IndexedDbStorage(name);
    expect((await next.open()).migration.state).toBe("done");
    next.close();
  });

  it("creates a database that was not there, with nothing in it", async () => {
    const name = fresh();
    const store = new IndexedDbStorage(name);
    expect((await store.open()).migration.state).toBe("converted");
    expect(await store.listDocuments()).toEqual([]);
    store.close();
  });
});

describe("opening a database an older build left at v1", () => {
  it("upgrades it through every v2 version, then converts it, inline annex bytes and all", async () => {
    const name = fresh();
    const db = new Dexie(name);
    db.version(1).stores({
      invoices: "id, clientId, updatedAt",
      clients: "id, acronym",
      templates: "id",
      kv: "key",
    });
    await db.open();
    const {
      annexes: _a,
      issueDate: _d,
      ...rest
    } = invoice("inv-old", {
      number: "MM-001",
      items: [item("i1", { annexRefs: ["a1"] })],
    });
    await db.table("invoices").put({
      ...rest,
      schemaVersion: 1,
      attachments: [
        { id: "a1", letter: "A", title: "Survey", fileName: "survey.pdf", data: pdf(5) },
      ],
    });
    await db.table("clients").bulkPut([
      { id: "first", name: "Acme Inc", acronym: "AI", createdAt: "2026-01-01T00:00:00.000Z" },
      { id: "second", name: "Alpha", acronym: "ai", createdAt: "2026-02-01T00:00:00.000Z" },
    ]);
    db.close();

    const store = new IndexedDbStorage(name);
    expect((await store.open()).migration.state).toBe("converted");
    const doc = (await store.get("documents", "inv-old"))!;
    // v3 of the v2 upgrades gave it the day it was created as its issue date.
    expect(doc.issueDate).toBe("2026-10-01");
    expect(doc.annexes).toEqual([{ id: "a1", assetHash: await sha256(pdf(5)), title: "Survey" }]);
    expect(doc.lines[0]!.citations).toEqual(["a1"]);
    expect(await bytesOf((await store.getAsset(doc.annexes[0]!.assetHash))!.bytes)).toEqual(
      await bytesOf(pdf(5)),
    );
    expect((await store.listClients()).map((c) => c.id)).toEqual(["first", "second"]);
    store.close();
  });
});

describe("rows v3 cannot hold, and amounts it holds otherwise", () => {
  it("are listed in the report, kept in the v2 tables, and the rest converts", async () => {
    const name = fresh();
    const tooPrecise = invoice("inv-x", { number: "X-1", items: [item("a", { qty: 0.1234567 })] });
    const mga = invoice("inv-mga", {
      currency: "MGA",
      items: [item("a", { unitPrice: 5000 })],
      paid: 1000,
    });
    await seedV4(name, { invoices: [tooPrecise, mga] });

    const store = new IndexedDbStorage(name);
    const { migration } = await store.open();
    const report = migration.state === "converted" ? migration.report : undefined;
    expect(report?.skipped).toEqual([
      expect.objectContaining({
        table: "invoices",
        id: "inv-x",
        label: "X-1",
        message: expect.stringContaining("0.1234567"),
      }),
    ]);
    expect(await store.get("documents", "inv-x")).toBeUndefined();
    expect((await store.get("documents", "inv-mga"))!.lines[0]!.unitPrice).toBe(100000);
    expect((await store.listPayments("inv-mga")).map((p) => p.amount)).toEqual([20000]);
    expect(report?.notes).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "inv-mga" })]),
    );
    store.close();
    expect((await rowsIn(name)).invoices).toHaveLength(2);
  });
});

/** Makes the first write to `table` in database `name` fail: a tab killed mid-write. */
function failFirstWrite(name: string, table: string): () => void {
  const addon = (db: Dexie) => {
    if (db.name !== name) return;
    let armed = true;
    db.use({
      stack: "dbcore",
      name: "fail-first-write",
      create: (down) => ({
        ...down,
        table: (tableName) => {
          const inner = down.table(tableName);
          if (tableName !== table) return inner;
          return {
            ...inner,
            mutate: (req) => {
              if (!armed) return inner.mutate(req);
              armed = false;
              return Promise.reject(new Error("the tab was killed mid-write"));
            },
          };
        },
      }),
    });
  };
  Dexie.addons.push(addon);
  return () => void Dexie.addons.splice(Dexie.addons.indexOf(addon), 1);
}

describe("a conversion that fails part-way", () => {
  it("between reading and writing (hashing the annexes): nothing is written, and the next open converts", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const killed = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(() => {
      throw new Error("the tab was killed while hashing");
    });

    const first = new IndexedDbStorage(name);
    const failure = await first.open().catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(MigrationError);
    expect((failure as Error).message).toMatch(/killed while hashing.*Nothing was changed/);
    first.close();
    killed.mockRestore();
    expect(digest).toBeDefined();
    expect(v3Count(await rowsIn(name))).toBe(0);
    expect(
      (await rowsIn(name))[META_STORE]!.some((r) => (r as { key: string }).key === "migrated:v2"),
    ).toBe(false);

    const next = new IndexedDbStorage(name);
    expect((await next.open()).migration.state).toBe("converted");
    expect((await next.listDocuments()).length).toBe(3);
    next.close();
  });

  it("in its write: the transaction is undone whole — not one record, no record of it — and the next open converts", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const restore = failFirstWrite(name, STORES.payments);
    const first = new IndexedDbStorage(name);
    const failure = await first.open().catch((err: unknown) => err);
    restore();
    first.close();
    expect(failure).toBeInstanceOf(MigrationError);
    const after = await rowsIn(name);
    expect(v3Count(after)).toBe(0);
    expect(after["v3_assetBytes"]).toEqual([]);

    const next = new IndexedDbStorage(name);
    expect((await next.open()).migration.state).toBe("converted");
    expect((await next.listPayments("inv-ls001")).length).toBe(1);
    next.close();
  });
});

describe("v2 rows written while the conversion runs", () => {
  it("are not lost: the write sees they changed, and the conversion starts again from them", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let wrote = false;
    // Today's build, in another tab, saves an invoice while this one hashes.
    vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, data) => {
      if (!wrote) {
        wrote = true;
        const other = new DexieAdapter(name);
        await other.putInvoice(invoice("inv-late", { number: "LATE-1" }));
      }
      return digest(algorithm, data);
    });

    const store = new IndexedDbStorage(name);
    expect((await store.open()).migration.state).toBe("converted");
    expect((await store.get("documents", "inv-late"))?.provenance).toEqual({
      from: "v2",
      number: "LATE-1",
      status: "draft",
    });
    expect((await store.listDocuments()).length).toBe(4);
    store.close();
  });
});

describe("v3 records written while the conversion runs", () => {
  it("are never merged into: the write finds them, and converts nothing", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let wrote = false;
    const mine = {
      id: "c-mine",
      name: "Mine",
      addresses: [],
      contacts: [],
      taxIds: [],
      createdAt: "2026-10-28T00:00:00.000Z",
      lastChange: { hlc: { ms: 1, counter: 0 }, deviceId: "d" },
    };
    // Something else writes a v3 record between this open's read and its write.
    vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, data) => {
      if (!wrote) {
        wrote = true;
        const db = libraryDB(name);
        await db.open();
        await db.table(STORES.clients).put(mine);
        db.close();
      }
      return digest(algorithm, data);
    });

    const store = new IndexedDbStorage(name);
    expect((await store.open()).migration.state).toBe("refused");
    expect(await store.listClients()).toEqual([mine]);
    expect(await store.listDocuments()).toEqual([]);
    store.close();
  });
});

describe("two tabs opening at once", () => {
  it("convert once: one writes, the other finds it written", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const a = new IndexedDbStorage(name);
    const b = new IndexedDbStorage(name);
    const outcomes = await Promise.all([a.open(), b.open()]);
    expect(outcomes.map((o) => o.migration.state).sort()).toEqual(["converted", "done"]);
    const rows = await rowsIn(name);
    expect(rows[STORES.businesses]).toHaveLength(1);
    expect(rows[STORES.documents]).toHaveLength(3);
    expect(rows[STORES.payments]).toHaveLength(1);
    for (const store of [a, b]) expect((await store.listDocuments()).length).toBe(3);
    a.close();
    b.close();
  });
});

describe("v3 records already there with no record of a conversion", () => {
  it("are never overwritten or merged into: nothing is converted, and the open says so", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const db = libraryDB(name);
    await db.open();
    const mine = {
      id: "c-mine",
      name: "Mine",
      addresses: [],
      contacts: [],
      taxIds: [],
      createdAt: "2026-10-28T00:00:00.000Z",
      lastChange: { hlc: { ms: 1, counter: 0 }, deviceId: "d" },
    };
    await db.table(STORES.clients).put(mine);
    db.close();

    const store = new IndexedDbStorage(name);
    const { migration } = await store.open();
    expect(migration).toEqual({
      state: "refused",
      reason: expect.stringContaining("already hold records"),
    });
    expect(await store.listClients()).toEqual([mine]);
    expect(await store.listDocuments()).toEqual([]);
    store.close();
  });
});

/** A raw connection that ignores "versionchange" (Dexie's would close itself). */
function holdOpen(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Whether `promise` settles within `ms`. */
async function settled(promise: Promise<unknown>, ms: number): Promise<boolean> {
  const done = promise.then(
    () => true,
    () => true,
  );
  return Promise.race([done, new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);
}

describe("an upgrade to the v3 tables that another connection blocks", () => {
  // Found in review: only Q0's move reported a block, so a tab of today's
  // build holding the database left this open waiting with no word.
  it("is reported at once, and the open goes on by itself once that connection closes", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    vi.spyOn(console, "warn").mockImplementation(() => {}); // Dexie reports the block
    const holder = await holdOpen(name);
    const onBlocked = vi.fn();
    const store = new IndexedDbStorage(name, { onBlocked });
    const opening = store.open();
    await vi.waitFor(() => expect(onBlocked).toHaveBeenCalledTimes(1), { timeout: 500 });
    expect(await settled(opening, 50)).toBe(false);

    holder.close();
    expect((await opening).migration.state).toBe("converted");
    expect(onBlocked).toHaveBeenCalledTimes(1);
    store.close();
  });

  it("is reported after the deadline when no blocked event reaches it", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const holder = await holdOpen(name);
    const first = new IndexedDbStorage(name); // its upgrade waits on the holder
    const firstOpening = first.open();
    const onBlocked = vi.fn();
    const second = new IndexedDbStorage(name, { onBlocked, blockedAfterMs: 50 });
    const opening = second.open(); // queued behind the first's: no event of its own
    await vi.waitFor(() => expect(onBlocked).toHaveBeenCalledTimes(1), { timeout: 500 });
    expect(await settled(opening, 50)).toBe(false);

    holder.close();
    const outcomes = await Promise.all([firstOpening, opening]);
    expect(outcomes.map((o) => o.migration.state).sort()).toEqual(["converted", "done"]);
    first.close();
    second.close();
  });

  it("is not reported when the open is only quick", async () => {
    const name = fresh();
    await seedWorkedExample(name);
    const onBlocked = vi.fn();
    const store = new IndexedDbStorage(name, { onBlocked });
    await store.open();
    await new Promise((r) => setTimeout(r, 20));
    expect(onBlocked).not.toHaveBeenCalled();
    store.close();
  });
});

describe("a database still under the pre-rename name", () => {
  it("is moved first, by Q0's move, then converted", async () => {
    const from = `old-${crypto.randomUUID()}`;
    const to = fresh();
    await seedWorkedExample(from);

    const store = new IndexedDbStorage(to, { movesFrom: from });
    const opened = await store.open();
    expect(opened.moved).toEqual({ copiedRows: 9, former: "deleted" });
    expect(opened.migration.state).toBe("converted");
    expect((await store.listDocuments()).length).toBe(3);
    expect((await Dexie.getDatabaseNames()).includes(from)).toBe(false);
    store.close();

    const next = new IndexedDbStorage(to, { movesFrom: from });
    const again = await next.open();
    expect(again.moved).toEqual({ copiedRows: 0, former: "none" });
    expect(again.migration.state).toBe("done");
    next.close();
  });

  it('by default is "invoice-maker", moved into "inevoice"', async () => {
    await seedWorkedExample("invoice-maker");
    const store = new IndexedDbStorage();
    const opened = await store.open();
    expect(opened.moved?.former).toBe("deleted");
    expect(opened.migration.state).toBe("converted");
    expect((await Dexie.getDatabaseNames()).sort()).toEqual(expect.arrayContaining(["inevoice"]));
    expect((await Dexie.getDatabaseNames()).includes("invoice-maker")).toBe(false);
    store.close();
  });
});
