import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeTotals as v2Totals } from "../money";
import type { Client as V2Client, Invoice, LineItem, Profile, Template } from "../types";
import {
  BusinessSchema,
  ClientSchema,
  computeTotals,
  DocumentSchema,
  PaymentSchema,
  AssetSchema,
} from "../v3";
import { convertV2, type AnnexFile, type V2Rows } from "./convert";

/**
 * The conversion of a v2 library into v3 records. The fixture is the data
 * `__seedFixture()` seeds (apps/web/src/dev/fixture.ts): two clients with
 * acronyms, the multi-page LS-001 with two annexes and their citations, a
 * paid amount and a percentage discount, a credit line under a fixed
 * discount, a final invoice with no client, MAD throughout.
 */

const OPTIONS = { deviceId: "dev-this", now: "2026-10-28T12:00:00.000Z", businessId: "biz-v2" };
const SURVEY = "a".repeat(64);
const TIMESHEET = "b".repeat(64);

const PROFILE: Profile = {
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

const ACME: V2Client = {
  id: "c-acme",
  name: "Acme Industries",
  acronym: "AI",
  createdAt: "2026-01-04T00:00:00.000Z",
  email: "ap@acme.example",
  address: "Casablanca",
};
const LODZ: V2Client = {
  id: "c-lodz",
  name: "Łódź Systems",
  acronym: "LS",
  createdAt: "2026-02-11T00:00:00.000Z",
  address: "Łódź, Poland",
};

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
    dueDate: "2026-10-31",
    terms: { preset: "net30" },
    from: { ...PROFILE.from },
    billTo: {},
    items: [],
    footer: { ...PROFILE.footer },
    slots: { ...SLOTS },
    annexes: [],
    createdAt: "2026-10-01T08:00:00.000Z",
    updatedAt: "2026-10-20T16:30:00.000Z",
    ...partial,
  };
}

const LONG_ITEMS = Array.from({ length: 26 }, (_, i) =>
  item(`run-${i + 1}`, {
    title: `Instrumentation run ${String(i + 1).padStart(2, "0")}`,
    ...(i % 3 === 0 ? { description: "Includes calibration and on-site verification." } : {}),
    qty: 1 + (i % 4),
    unitPrice: 45000 + i * 1500,
    taxPct: i % 2 === 0 ? 20 : 0,
    annexRefs: i === 0 ? ["survey"] : i === 3 ? ["survey", "timesheet"] : [],
  }),
);

const LS001 = invoice("inv-ls001", {
  clientId: LODZ.id,
  number: "LS-001",
  billTo: { name: LODZ.name, address: LODZ.address! },
  items: LONG_ITEMS,
  discount: { kind: "pct", value: 7.5 },
  paid: 250000,
  annexes: [
    { id: "survey", title: "Łódź site survey", fileName: "site-survey.pdf", sizeBytes: 812 },
    { id: "timesheet", title: "Timesheet Q1", fileName: "timesheet-q1.pdf", sizeBytes: 640 },
  ],
});

const CREDIT = invoice("inv-ai001", {
  clientId: ACME.id,
  number: "AI-001",
  billTo: { name: ACME.name, email: ACME.email!, address: ACME.address! },
  items: [
    item("consult", { title: "Consulting, February", unitPrice: 320000, taxPct: 20 }),
    item("credit", { title: "Credit — cancelled workshop", unitPrice: -80000, taxPct: 20 }),
  ],
  discount: { kind: "fixed", value: 15000 },
});

const ONE_OFF = invoice("inv-wal001", {
  number: "WAL-001",
  billTo: { name: "Walk-in Client" },
  status: "final",
  items: [item("calibration", { title: "One-off calibration", unitPrice: 60000 })],
});

function file(hash: string, size: number): AnnexFile<string> {
  return { hash, size, bytes: `bytes of ${hash.slice(0, 4)}` };
}

function rows(partial: Partial<V2Rows<string>> = {}): V2Rows<string> {
  return {
    profile: PROFILE,
    clients: [ACME, LODZ],
    invoices: [LS001, CREDIT, ONE_OFF],
    templates: [],
    annexFiles: new Map([
      [
        LS001.id,
        new Map([
          ["survey", file(SURVEY, 812)],
          ["timesheet", file(TIMESHEET, 640)],
        ]),
      ],
    ]),
    ...partial,
  };
}

const convert = (r: V2Rows<string> = rows()) => convertV2(r, OPTIONS);
const doc = (out: ReturnType<typeof convert>, id: string) => {
  const found = out.documents.find((d) => d.id === id);
  if (!found) throw new Error(`no document ${id}: ${JSON.stringify(out.report.skipped)}`);
  return found;
};

describe("the worked example", () => {
  it("converts every row into a v3 record its schema accepts, and skips none", () => {
    const out = convert();
    expect(out.report.skipped).toEqual([]);
    expect(out.businesses).toHaveLength(1);
    expect(out.clients.map((c) => c.id)).toEqual(["c-acme", "c-lodz"]);
    expect(out.documents.map((d) => d.id)).toEqual(["inv-ls001", "inv-ai001", "inv-wal001"]);
    expect(out.payments).toHaveLength(1);
    expect(out.assets.map((a) => a.asset.hash)).toEqual([SURVEY, TIMESHEET]);
    for (const b of out.businesses) expect(BusinessSchema.safeParse(b).error).toBeUndefined();
    for (const c of out.clients) expect(ClientSchema.safeParse(c).error).toBeUndefined();
    for (const d of out.documents) expect(DocumentSchema.safeParse(d).error).toBeUndefined();
    for (const p of out.payments) expect(PaymentSchema.safeParse(p).error).toBeUndefined();
    for (const a of out.assets) expect(AssetSchema.safeParse(a.asset).error).toBeUndefined();
    expect(out.report.made).toEqual({
      businesses: 1,
      clients: 2,
      documents: 3,
      payments: 1,
      assets: 2,
    });
    expect(out.report.read).toEqual({
      profile: 1,
      clients: 2,
      invoices: 3,
      templates: 0,
      annexes: 2,
    });
  });

  it("is the same every time for the same rows", () => {
    expect(convert()).toEqual(convert());
  });

  it("totals every invoice as v2 did", () => {
    const out = convert();
    for (const v2 of [LS001, CREDIT, ONE_OFF]) {
      const v3 = computeTotals(doc(out, v2.id), out.payments);
      const was = v2Totals(v2);
      expect(
        [v3.subtotal, v3.discountAmount, v3.taxAmount, v3.total, v3.paid, v3.balanceDue],
        v2.id,
      ).toEqual([was.subtotal, was.discountAmt, was.taxAmt, was.total, was.paid, was.balanceDue]);
    }
    expect(out.report.notes.filter((n) => n.message.includes("total"))).toEqual([]);
  });
});

describe("the profile becomes the business", () => {
  it("with its name, address, contact, bank account and defaults, as typed", () => {
    const [business] = convert().businesses;
    expect(business).toEqual({
      id: "biz-v2",
      legalName: "Kestrel Labs SARL",
      address: { lines: ["Rabat, Morocco"] },
      taxIds: [],
      contact: { email: "billing@kestrellabs.example", phone: "+212 5 37 00 00 00" },
      bankAccounts: [
        {
          id: "bank-1",
          holder: "Kestrel Labs SARL",
          bankName: "Banque Populaire",
          iban: "MA64 0111 0000 0000 0000 0000 123",
          bic: "BCPOMAMC",
        },
      ],
      defaults: {
        currency: "MAD",
        language: "en",
        terms: { kind: "preset", preset: "net30" },
        designId: "classic",
        paperSize: "a4",
        bankAccountId: "bank-1",
      },
      fiscalYearStart: { month: 1, day: 1 },
      numbering: { series: [] },
      createdAt: OPTIONS.now,
      lastChange: { hlc: { ms: Date.parse(OPTIONS.now), counter: 0 }, deviceId: "dev-this" },
    });
  });

  it("carries the thank-you line in its three states, and the footer text", () => {
    const removed = convertV2(
      rows({
        profile: { ...PROFILE, footer: { note: "", extra: "SARL au capital de 10 000 MAD" } },
      }),
      OPTIONS,
    );
    expect(removed.businesses[0]!.defaults).toMatchObject({
      thankYou: "",
      footerText: "SARL au capital de 10 000 MAD",
    });
    expect(convert().businesses[0]!.defaults).not.toHaveProperty("thankYou");
  });

  it("is made with v2's own defaults when there is no profile, and the report says so", () => {
    const out = convertV2(rows({ profile: undefined }), OPTIONS);
    expect(out.businesses[0]).toMatchObject({
      legalName: "",
      address: { lines: [] },
      bankAccounts: [],
      defaults: { currency: "USD", language: "en", designId: "classic", paperSize: "a4" },
    });
    expect(out.report.read.profile).toBe(0);
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "profile",
          message: expect.stringMatching(/no profile/i),
        }),
      ]),
    );
  });

  it("is not made when nothing needs it: no profile, and no invoice to belong to it", () => {
    const empty = convertV2(
      { profile: undefined, clients: [ACME], invoices: [], templates: [], annexFiles: new Map() },
      OPTIONS,
    );
    expect(empty.businesses).toEqual([]);
    expect(empty.report.made.businesses).toBe(0);
    expect(empty.report.notes.filter((n) => n.table === "profile")).toEqual([]);
    expect(empty.clients).toHaveLength(1);
  });

  it("is still made when the profile is not one at all, which is reported", () => {
    const out = convertV2(rows({ profile: "not a profile" }), OPTIONS);
    expect(out.businesses).toHaveLength(1);
    expect(out.report.skipped).toEqual([expect.objectContaining({ table: "profile" })]);
  });

  // Found in review: one field the schema refused emptied the whole business.
  it("keeps every field it can read when one cannot be, and notes the one it drops", () => {
    const profile = {
      from: { name: "Kestrel Labs SARL", address: "Rabat", email: 5 },
      footer: { bank: { iban: "MA64 0111" } },
      defaultTerms: {},
      defaultLanguage: "de",
    };
    const out = convertV2(rows({ profile }), OPTIONS);
    expect(out.businesses[0]).toMatchObject({
      legalName: "Kestrel Labs SARL",
      address: { lines: ["Rabat"] },
      bankAccounts: [{ id: "bank-1", holder: "", iban: "MA64 0111" }],
      defaults: { language: "en" },
    });
    expect(out.businesses[0]).not.toHaveProperty("contact");
    expect(out.report.skipped).toEqual([]);
    const said = out.report.notes.filter((n) => n.table === "profile").map((n) => n.message);
    for (const field of ["from.email", "defaultTerms", "defaultLanguage"]) {
      expect(said.join("\n"), field).toContain(field);
    }
  });
});

describe("clients", () => {
  it("keep their id, name, address and contact; the acronym is reported, not carried", () => {
    const out = convert();
    expect(out.clients[0]).toEqual({
      id: "c-acme",
      name: "Acme Industries",
      addresses: [{ id: "address-1", address: { lines: ["Casablanca"] } }],
      contacts: [{ id: "contact-1", email: "ap@acme.example" }],
      taxIds: [],
      createdAt: "2026-01-04T00:00:00.000Z",
      lastChange: {
        hlc: { ms: Date.parse("2026-01-04T00:00:00.000Z"), counter: 0 },
        deviceId: "dev-this",
      },
    });
    expect(out.clients[1]!.contacts).toEqual([]);
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "clients",
          id: "c-acme",
          message: expect.stringContaining("AI"),
        }),
        expect.objectContaining({
          table: "clients",
          id: "c-lodz",
          message: expect.stringContaining("LS"),
        }),
      ]),
    );
  });

  it("whose name v3 cannot hold are skipped, with the reason", () => {
    const blank = { ...ACME, id: "c-blank", name: "​" };
    const out = convertV2(rows({ clients: [blank, LODZ] }), OPTIONS);
    expect(out.clients.map((c) => c.id)).toEqual(["c-lodz"]);
    expect(out.report.skipped).toEqual([
      expect.objectContaining({
        table: "clients",
        id: "c-blank",
        message: expect.stringContaining("name"),
      }),
    ]);
  });
});

describe("invoices become drafts", () => {
  it("keeping the v2 number and status as provenance, never as a number", () => {
    const out = convert();
    expect(doc(out, "inv-ls001")).toMatchObject({
      status: "draft",
      kind: "invoice",
      provenance: { from: "v2", number: "LS-001", status: "draft" },
    });
    expect(doc(out, "inv-wal001").provenance).toEqual({
      from: "v2",
      number: "WAL-001",
      status: "final",
    });
    for (const d of out.documents) expect(d).not.toHaveProperty("number");
    const unnumbered = convertV2(rows({ invoices: [invoice("inv-x")] }), OPTIONS);
    expect(doc(unnumbered, "inv-x").provenance).toEqual({ from: "v2", status: "draft" });
  });

  it("with the parties as the invoice held them, and the client link", () => {
    const out = convert();
    expect(doc(out, "inv-ls001").seller).toEqual({
      name: "Kestrel Labs SARL",
      address: { lines: ["Rabat, Morocco"] },
      taxIds: [],
      contact: { email: "billing@kestrellabs.example", phone: "+212 5 37 00 00 00" },
    });
    expect(doc(out, "inv-ls001").buyer).toEqual({
      clientId: "c-lodz",
      name: "Łódź Systems",
      address: { lines: ["Łódź, Poland"] },
      taxIds: [],
    });
    expect(doc(out, "inv-wal001").buyer).toEqual({
      name: "Walk-in Client",
      address: { lines: [] },
      taxIds: [],
    });
    expect(
      convertV2(rows({ invoices: [invoice("inv-x")] }), OPTIONS).documents[0],
    ).not.toHaveProperty("buyer");
  });

  it("keeping a typed address's lines, blank ones and all", () => {
    const typed = invoice("inv-x", {
      billTo: { name: "B", address: "Rue 1\n\nBât. C\n75001 Paris\nFrance" },
    });
    expect(
      doc(convertV2(rows({ invoices: [typed] }), OPTIONS), "inv-x").buyer!.address.lines,
    ).toEqual(["Rue 1", "", "Bât. C", "75001 Paris", "France"]);
  });

  it("with lines as exact decimals, in v2's unit-less count, taxed by rate", () => {
    const ls = doc(convert(), "inv-ls001");
    expect(ls.lines[0]).toEqual({
      id: "run-1",
      title: "Instrumentation run 01",
      description: "Includes calibration and on-site verification.",
      quantity: "1",
      unit: "C62",
      unitPrice: 45000,
      tax: { category: "S", rate: "20" },
      citations: ["survey"],
      custom: {},
    });
    expect(ls.lines[1]!.tax).toEqual({ category: "Z", rate: "0" });
    expect(ls.lines[3]!.citations).toEqual(["survey", "timesheet"]);
    expect(ls.discount).toEqual({ kind: "percent", rate: "7.5" });
    const credit = doc(convert(), "inv-ai001");
    expect(credit.lines[1]!.unitPrice).toBe(-80000);
    expect(credit.discount).toEqual({ kind: "fixed", amount: 15000 });
  });

  it("reading fractional quantities and rates exactly, as the shortest decimal that is the number", () => {
    const precise = invoice("inv-x", {
      items: [
        item("a", { qty: 0.1, taxPct: 8.875 }),
        item("b", { qty: 1e-6, taxPct: 5.5 }),
        item("c", { qty: 2.5e3 }),
      ],
      discount: { kind: "pct", value: 12.25 },
    });
    const d = doc(convertV2(rows({ invoices: [precise] }), OPTIONS), "inv-x");
    expect(d.lines.map((l) => [l.quantity, l.tax.rate])).toEqual([
      ["0.1", "8.875"],
      ["0.000001", "5.5"],
      ["2500", "0"],
    ]);
    expect(d.discount).toEqual({ kind: "percent", rate: "12.25" });
  });

  it("with annexes as assets by hash, ids, titles and citations kept", () => {
    const out = convert();
    expect(doc(out, "inv-ls001").annexes).toEqual([
      { id: "survey", assetHash: SURVEY, title: "Łódź site survey" },
      { id: "timesheet", assetHash: TIMESHEET, title: "Timesheet Q1" },
    ]);
    expect(out.assets).toEqual([
      {
        asset: {
          hash: SURVEY,
          mediaType: "application/pdf",
          size: 812,
          originalName: "site-survey.pdf",
        },
        bytes: "bytes of aaaa",
      },
      {
        asset: {
          hash: TIMESHEET,
          mediaType: "application/pdf",
          size: 640,
          originalName: "timesheet-q1.pdf",
        },
        bytes: "bytes of bbbb",
      },
    ]);
  });

  it("storing the same file attached twice, or to two invoices, once", () => {
    const twice = invoice("inv-x", {
      annexes: [
        { id: "a1", title: "Survey", fileName: "survey.pdf", sizeBytes: 812 },
        { id: "a2", title: "Survey, again", fileName: "survey.pdf", sizeBytes: 812 },
      ],
    });
    const other = invoice("inv-y", {
      annexes: [{ id: "a1", title: "", fileName: "copy.pdf", sizeBytes: 812 }],
    });
    const out = convertV2(
      rows({
        invoices: [twice, other],
        annexFiles: new Map([
          [
            "inv-x",
            new Map([
              ["a1", file(SURVEY, 812)],
              ["a2", file(SURVEY, 812)],
            ]),
          ],
          ["inv-y", new Map([["a1", file(SURVEY, 812)]])],
        ]),
      }),
      OPTIONS,
    );
    expect(out.assets.map((a) => a.asset.hash)).toEqual([SURVEY]);
    expect(doc(out, "inv-x").annexes.map((a) => [a.id, a.assetHash])).toEqual([
      ["a1", SURVEY],
      ["a2", SURVEY],
    ]);
    // Its title was blank, so v2 printed its file name; the asset is named
    // after the first file, so the title takes the name v2 printed.
    expect(doc(out, "inv-y").annexes[0]!.title).toBe("copy.pdf");
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-y", message: expect.stringContaining("copy.pdf") }),
      ]),
    );
  });

  it("saying, when an annex is left out, which letters the ones after it now print as", () => {
    const two = invoice("inv-x", {
      annexes: [
        { id: "a", title: "First", fileName: "a.pdf", sizeBytes: 5 },
        { id: "b", title: "Second", fileName: "b.pdf", sizeBytes: 10 },
      ],
      items: [item("l1", { annexRefs: ["a", "b"] })],
    });
    const files = new Map([["inv-x", new Map([["b", file(TIMESHEET, 10)]])]]);
    const out = convertV2(rows({ invoices: [two], annexFiles: files }), OPTIONS);
    expect(doc(out, "inv-x").annexes.map((a) => a.id)).toEqual(["b"]);
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "inv-x",
          message: expect.stringContaining("B now prints as A"),
        }),
      ]),
    );
  });

  it("leaving out, and reporting, an annex whose bytes are not stored", () => {
    const out = convertV2(
      rows({ annexFiles: new Map([[LS001.id, new Map([["survey", file(SURVEY, 812)]])]]) }),
      OPTIONS,
    );
    const ls = doc(out, "inv-ls001");
    expect(ls.annexes.map((a) => a.id)).toEqual(["survey"]);
    expect(ls.lines[3]!.citations).toEqual(["survey"]);
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "invoices",
          id: "inv-ls001",
          message: expect.stringContaining("Timesheet Q1"),
        }),
      ]),
    );
  });

  it("with the footer: the payment account as typed, the thank-you line's three states, the footer text", () => {
    const states = [undefined, "", "Merci !"].map((note, i) =>
      invoice(`inv-${i}`, {
        footer: { ...(note === undefined ? {} : { note }), extra: "RC 1234" },
      }),
    );
    const out = convertV2(rows({ invoices: states }), OPTIONS);
    expect(out.documents.map((d) => d.thankYou)).toEqual([undefined, "", "Merci !"]);
    expect(out.documents[0]).not.toHaveProperty("thankYou");
    expect(out.documents.map((d) => d.footerText)).toEqual(["RC 1234", "RC 1234", "RC 1234"]);
    expect(doc(convert(), "inv-ls001").paymentAccount).toEqual({
      id: "bank-1",
      holder: "Kestrel Labs SARL",
      bankName: "Banque Populaire",
      iban: "MA64 0111 0000 0000 0000 0000 123",
      bic: "BCPOMAMC",
    });
  });

  it("with the rest of what v2 held: dates, terms, language, the forced tax column", () => {
    const custom = invoice("inv-x", {
      terms: { text: "Payable à réception" },
      language: "fr",
      showTax: true,
    });
    const d = doc(convertV2(rows({ invoices: [custom] }), OPTIONS), "inv-x");
    expect(d).toMatchObject({
      issueDate: "2026-10-01",
      dueDate: "2026-10-31",
      terms: { kind: "custom", text: "Payable à réception" },
      language: "fr",
      currency: "MAD",
      showTax: true,
      paperSize: "a4",
      businessId: "biz-v2",
      createdAt: "2026-10-01T08:00:00.000Z",
      lastChange: {
        hlc: { ms: Date.parse("2026-10-20T16:30:00.000Z"), counter: 0 },
        deviceId: "dev-this",
      },
    });
    expect(
      doc(convertV2(rows({ invoices: [invoice("inv-y", { showTax: false })] }), OPTIONS), "inv-y"),
    ).not.toHaveProperty("showTax");
  });

  it("in the design its slots name, and an unknown variant in the slot's default, reported", () => {
    const layouts = [
      ["header/A", "parties/A", "classic"],
      ["header/B", "parties/B", "columns"],
      ["header/A", "parties/B", "classic-with-columns-parties"],
      ["header/B", "parties/A", "columns-with-classic-parties"],
      ["header/Z", "parties/A", "classic"],
    ] as const;
    const out = convertV2(
      rows({
        invoices: layouts.map(([header, parties], i) =>
          invoice(`inv-${i}`, { slots: { ...SLOTS, header: header as never, parties } }),
        ),
      }),
      OPTIONS,
    );
    expect(out.documents.map((d) => d.designId)).toEqual(layouts.map(([, , design]) => design));
    expect(out.report.notes.filter((n) => n.table === "invoices")).toEqual([
      expect.objectContaining({ id: "inv-4", message: expect.stringContaining("header/Z") }),
    ]);
  });
});

describe("the paid amount", () => {
  // Found in review: an invoice saved before its issue date got a payment
  // received before it was issued.
  it("is never dated before the issue date", () => {
    const early = invoice("inv-x", {
      issueDate: "2026-12-01",
      updatedAt: "2026-11-01T00:00:00.000Z",
      items: [item("a")],
      paid: 100,
    });
    const out = convertV2(rows({ invoices: [early] }), OPTIONS);
    expect(out.payments.map((p) => p.date)).toEqual(["2026-12-01"]);
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-x", message: expect.stringContaining("2026-12-01") }),
      ]),
    );
  });

  it("is dated in the time zone the conversion is given, else in UTC", () => {
    const late = invoice("inv-x", {
      updatedAt: "2026-10-20T16:30:00.000Z",
      items: [item("a")],
      paid: 100,
    });
    const inTokyo = convertV2(rows({ invoices: [late] }), { ...OPTIONS, timeZone: "Asia/Tokyo" });
    expect(inTokyo.payments.map((p) => p.date)).toEqual(["2026-10-21"]);
    expect(inTokyo.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-x", message: expect.stringContaining("Asia/Tokyo") }),
      ]),
    );
    expect(convertV2(rows({ invoices: [late] }), OPTIONS).payments.map((p) => p.date)).toEqual([
      "2026-10-20",
    ]);
  });

  it("is dated in the zone's canonical name, and a zone it cannot use is reported, UTC used", () => {
    const late = invoice("inv-x", {
      updatedAt: "2026-10-20T16:30:00.000Z",
      items: [item("a")],
      paid: 100,
    });
    const noteOf = (out: ReturnType<typeof convert>) =>
      out.report.notes.find((n) => n.id === "inv-x" && n.message.startsWith("Paid"))!.message;

    const lower = convertV2(rows({ invoices: [late] }), { ...OPTIONS, timeZone: "asia/tokyo" });
    expect(lower.payments.map((p) => p.date)).toEqual(["2026-10-21"]);
    expect(noteOf(lower)).toContain("(Asia/Tokyo)");

    for (const zone of ["Mars/Olympus", ""]) {
      const out = convertV2(rows({ invoices: [late] }), { ...OPTIONS, timeZone: zone });
      expect(
        out.payments.map((p) => p.date),
        zone,
      ).toEqual(["2026-10-20"]);
      expect(noteOf(out), zone).toContain(`the zone "${zone}" was not recognised; UTC was used`);
    }
  });

  it("becomes one payment, dated the day the invoice was last saved, which the report says", () => {
    const out = convert();
    expect(out.payments).toEqual([
      {
        id: "inv-ls001-paid",
        documentId: "inv-ls001",
        amount: 250000,
        date: "2026-10-20",
        lastChange: {
          hlc: { ms: Date.parse("2026-10-20T16:30:00.000Z"), counter: 0 },
          deviceId: "dev-this",
        },
      },
    ]);
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          table: "invoices",
          id: "inv-ls001",
          message: expect.stringContaining("2026-10-20"),
        }),
      ]),
    );
  });

  it("of nothing makes no payment", () => {
    expect(
      convertV2(rows({ invoices: [invoice("inv-x", { paid: 0 })] }), OPTIONS).payments,
    ).toEqual([]);
  });
});

describe("MGA and MRU", () => {
  it("multiply every amount by 20 — v2 counted fifths, v3 hundredths — and say so", () => {
    const mga = invoice("inv-mga", {
      currency: "MGA",
      items: [item("a", { unitPrice: 5000 })],
      discount: { kind: "fixed", value: 100 },
      paid: 1000,
    });
    const out = convertV2(rows({ invoices: [mga] }), OPTIONS);
    const d = doc(out, "inv-mga");
    expect(d.lines[0]!.unitPrice).toBe(100000);
    expect(d.discount).toEqual({ kind: "fixed", amount: 2000 });
    expect(out.payments[0]!.amount).toBe(20000);
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-mga", message: expect.stringContaining("20") }),
      ]),
    );
  });

  it("report a total v3 computes differently, where v2's arithmetic in fifths was wrong", () => {
    // 10% tax on 100.0 MGA: v2 gives 40 fifths of tax (dinero.js scales
    // percentages in base 5); v3 gives 10.00.
    const mga = invoice("inv-mga", {
      currency: "MGA",
      items: [item("a", { unitPrice: 500, taxPct: 10 })],
    });
    const out = convertV2(rows({ invoices: [mga] }), OPTIONS);
    expect(computeTotals(doc(out, "inv-mga"), []).total).toBe(11000);
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-mga", message: expect.stringMatching(/total/) }),
      ]),
    );
  });
});

describe("rows v3 cannot hold", () => {
  const skipped = (inv: unknown) => convertV2(rows({ invoices: [inv] }), OPTIONS).report.skipped;

  it("are skipped whole, with the reason, and make no payment", () => {
    const tooPrecise = invoice("inv-x", { items: [item("a", { qty: 0.1234567 })], paid: 100 });
    const out = convertV2(rows({ invoices: [tooPrecise] }), OPTIONS);
    expect(out.documents).toEqual([]);
    expect(out.payments).toEqual([]);
    expect(out.report.skipped).toEqual([
      {
        table: "invoices",
        id: "inv-x",
        label: "inv-x",
        message: expect.stringContaining("0.1234567"),
      },
    ]);
  });

  it("a rate with more decimals than v3 keeps", () => {
    expect(skipped(invoice("inv-x", { items: [item("a", { taxPct: 6.93751 })] }))).toEqual([
      expect.objectContaining({ message: expect.stringContaining("6.93751") }),
    ]);
  });

  it("an id v3 cannot use", () => {
    expect(skipped(invoice("inv x"))).toEqual([
      expect.objectContaining({ id: "inv x", message: expect.stringContaining("id") }),
    ]);
    expect(skipped(invoice("inv-x", { items: [item("a.b")] }))).toEqual([
      expect.objectContaining({ id: "inv-x", message: expect.stringContaining("a.b") }),
    ]);
  });

  it("an amount past ±10^15 minor units, as MGA's ×20 can make one", () => {
    const huge = invoice("inv-x", { currency: "MGA", items: [item("a", { unitPrice: 10 ** 14 })] });
    expect(skipped(huge)).toEqual([
      expect.objectContaining({ message: expect.stringContaining("10000000") }),
    ]);
  });

  it("a row no v2 build wrote", () => {
    expect(skipped({ id: "inv-x", items: "none" })).toEqual([
      expect.objectContaining({ id: "inv-x" }),
    ]);
    expect(skipped(null)).toEqual([expect.objectContaining({ id: "" })]);
  });

  it("a currency v3 does not know", () => {
    expect(skipped(invoice("inv-x", { currency: "XXX" }))).toEqual([
      expect.objectContaining({ message: expect.stringContaining("XXX") }),
    ]);
  });

  it("a paid amount past the bound: the invoice converts, its payment is reported", () => {
    const out = convertV2(
      rows({ invoices: [invoice("inv-x", { currency: "MGA", paid: 10 ** 14 })] }),
      OPTIONS,
    );
    expect(out.documents.map((d) => d.id)).toEqual(["inv-x"]);
    expect(out.payments).toEqual([]);
    expect(out.report.skipped).toEqual([
      expect.objectContaining({
        table: "invoices",
        id: "inv-x",
        message: expect.stringMatching(/paid/i),
      }),
    ]);
  });
});

describe("a row with only what v2 requires", () => {
  // Found re-running the reviewer's probes: a part read on its own was
  // declared required, so an invoice with no terms — most of them — was
  // skipped whole.
  it("converts: no terms, no due date, no discount, nothing paid", () => {
    const { terms: _t, dueDate: _d, ...bare } = invoice("inv-bare");
    const out = convertV2(rows({ invoices: [bare as Invoice] }), OPTIONS);
    expect(out.report.skipped).toEqual([]);
    expect(doc(out, "inv-bare")).not.toHaveProperty("terms");
  });
});

describe("what a row holds that v3 has no field for", () => {
  // Found in review: unknown nested keys went without a word, where unknown
  // top-level keys were noted.
  it("is noted, at every depth, field by field", () => {
    const odd = {
      ...invoice("inv-x", {
        from: { name: "Me", vat: "FR123" } as never,
        items: [{ ...item("l1"), unit: "h", sku: "X1" } as never],
        footer: { note: "hi", bank: { iban: "X", label: "main" } as never },
        annexes: [],
      }),
      mystery: 1,
    };
    const out = convertV2(rows({ invoices: [odd] }), OPTIONS);
    expect(out.documents.map((d) => d.id)).toEqual(["inv-x"]);
    const said = out.report.notes
      .filter((n) => n.id === "inv-x")
      .map((n) => n.message)
      .join("\n");
    for (const path of [
      "mystery",
      "from.vat",
      "items.0.unit",
      "items.0.sku",
      "footer.bank.label",
    ]) {
      expect(said, path).toContain(path);
    }
  });

  it("includes terms that named both a preset and text: v2 printed the preset, and the text is noted", () => {
    const both = invoice("inv-x", { terms: { preset: "net30", text: "50% upfront" } as never });
    const out = convertV2(rows({ invoices: [both] }), OPTIONS);
    expect(doc(out, "inv-x").terms).toEqual({ kind: "preset", preset: "net30" });
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-x", message: expect.stringContaining("50% upfront") }),
      ]),
    );
  });

  it("includes terms with neither, which v2 printed as none: the invoice converts without them", () => {
    const neither = invoice("inv-x", { terms: {} as never });
    const out = convertV2(rows({ invoices: [neither] }), OPTIONS);
    expect(doc(out, "inv-x")).not.toHaveProperty("terms");
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-x", message: expect.stringContaining("terms") }),
      ]),
    );
  });
});

describe("client links", () => {
  it("to a client that was not converted, or is not in the v2 data, are kept and noted", () => {
    const blank = { ...ACME, id: "c-blank", name: "\u200b" };
    const out = convertV2(
      rows({
        clients: [blank],
        invoices: [
          invoice("inv-1", { clientId: "c-blank" }),
          invoice("inv-2", { clientId: "ghost" }),
        ],
      }),
      OPTIONS,
    );
    expect(out.documents.map((d) => d.buyer?.clientId)).toEqual(["c-blank", "ghost"]);
    const said = out.report.notes.filter((n) => n.table === "invoices");
    expect(said).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-1", message: expect.stringContaining("c-blank") }),
        expect.objectContaining({ id: "inv-2", message: expect.stringContaining("ghost") }),
      ]),
    );
  });

  it("to an id v3 cannot use are dropped, and noted: the invoice still converts", () => {
    const out = convertV2(
      rows({ invoices: [invoice("inv-1", { clientId: "c x", billTo: { name: "B" } })] }),
      OPTIONS,
    );
    expect(doc(out, "inv-1").buyer).toEqual({ name: "B", address: { lines: [] }, taxIds: [] });
    expect(out.report.notes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "inv-1", message: expect.stringContaining("c x") }),
      ]),
    );
  });
});

describe("two rows with one id", () => {
  it("keep the first, and the other is reported, not converted", () => {
    const out = convertV2(
      rows({
        clients: [ACME, { ...ACME, name: "Acme twin" }],
        invoices: [invoice("dup", { number: "A-1" }), invoice("dup", { number: "A-2" })],
      }),
      OPTIONS,
    );
    expect(out.clients.map((c) => c.name)).toEqual(["Acme Industries"]);
    expect(out.documents.map((d) => d.provenance?.number)).toEqual(["A-1"]);
    expect(out.report.skipped).toEqual([
      expect.objectContaining({
        table: "clients",
        id: "c-acme",
        message: expect.stringContaining("same id"),
      }),
      expect.objectContaining({
        table: "invoices",
        id: "dup",
        label: "A-2",
        message: expect.stringContaining("same id"),
      }),
    ]);
  });
});

describe("template presets", () => {
  it("have no home in v3 yet: each is reported, and stays in the v2 table", () => {
    const preset: Template = { id: "t1", name: "Mine", slots: { ...SLOTS, header: "header/B" } };
    const out = convertV2(rows({ templates: [preset] }), OPTIONS);
    expect(out.report.skipped).toEqual([
      { table: "templates", id: "t1", label: "Mine", message: expect.stringContaining("design") },
    ]);
  });
});

describe("the report", () => {
  it("states the rules every conversion applies", () => {
    const { rules } = convert().report;
    for (const word of [
      "provenance",
      "payment",
      "S",
      "Z",
      "C62",
      "classic",
      "acronym",
      "20",
      "clock",
    ]) {
      expect(rules.join("\n"), word).toContain(word);
    }
  });
});

describe("whatever the rows hold", () => {
  it("never throws, and every record it makes is one its schema accepts", () => {
    fc.assert(
      fc.property(
        fc.anything(),
        fc.array(fc.anything(), { maxLength: 3 }),
        fc.array(fc.anything(), { maxLength: 3 }),
        (profile, clients, invoices) => {
          const out = convertV2(
            { profile, clients, invoices, templates: [], annexFiles: new Map() },
            OPTIONS,
          );
          for (const d of out.documents) expect(DocumentSchema.safeParse(d).success).toBe(true);
          for (const c of out.clients) expect(ClientSchema.safeParse(c).success).toBe(true);
          for (const b of out.businesses) expect(BusinessSchema.safeParse(b).success).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });
});
