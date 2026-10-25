import { describe, expect, it } from "vitest";
import { DocumentSchema, type IssuedDocument } from "./document";
import { EN16931_MAPPING, EN16931_UNMAPPED, en16931Values } from "./en16931";
import { computeTotals } from "./totals";

const NOW = "2026-10-25T09:00:00.000Z";
const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };
const SURVEY = "a".repeat(64);

/** A credit note with every field the mapping reads filled in. */
const creditNote: IssuedDocument = {
  id: "doc2",
  kind: "creditNote",
  status: "issued",
  creditFor: { documentId: "doc1", number: "ACME-26-0001", issueDate: "2026-10-01" },
  number: "ACME-26CN-0001",
  series: "s-cn",
  fiscalYear: 2026,
  sequence: 1,
  businessId: "biz1",
  seller: {
    name: "Atelier Nord SARL",
    displayName: "Atelier Nord",
    address: {
      lines: ["12 rue de la Paix", "Bâtiment B", "3e étage"],
      city: "Paris",
      postalCode: "75002",
      subdivision: "Île-de-France",
      country: "FR",
    },
    taxIds: [
      { scheme: "vat", value: "FR40303265045" },
      { scheme: "fr-siret", value: "30326504500018" },
      { scheme: "ma-if", value: "12345678" },
      { scheme: "other", label: "Capital", value: "10 000 EUR" },
    ],
    contact: { name: "Sam Rivera", email: "sam@ateliernord.example", phone: "+33 1 00 00 00 00" },
  },
  buyer: {
    clientId: "cli1",
    name: "Acme Industries Ltd",
    displayName: "Acme",
    address: {
      lines: ["1 Park Row", "Floor 3", "Suite 2"],
      city: "Leeds",
      postalCode: "LS1 5HN",
      subdivision: "West Yorkshire",
      country: "GB",
    },
    taxIds: [
      { scheme: "vat", value: "GB123456789" },
      { scheme: "gb-crn", value: "01234567" },
    ],
    contact: { name: "Accounts", email: "ap@acme.example", phone: "+44 113 000 0000" },
  },
  issueDate: "2026-10-25",
  dueDate: "2026-11-24",
  currency: "EUR",
  language: "fr",
  terms: { kind: "preset", preset: "net30" },
  columns: [],
  lines: [
    {
      id: "l1",
      title: "Site survey",
      description: "Two days on site",
      quantity: "1.5",
      unit: "DAY",
      unitPrice: 60000,
      tax: { category: "S", rate: "20" },
      citations: ["a1"],
      custom: {},
    },
    {
      id: "l2",
      title: "Travel",
      description: "Train, Paris–Leeds",
      quantity: "1",
      unit: "C62",
      unitPrice: 15000,
      tax: { category: "AE", rate: "0" },
      citations: [],
      custom: {},
    },
  ],
  discount: { kind: "fixed", amount: 5000 },
  paymentAccount: {
    id: "acc1",
    holder: "Atelier Nord SARL",
    iban: "FR1420041010050500013M02606",
    bic: "BNPAFRPP",
  },
  notes: "Correction of ACME-26-0001",
  annexes: [
    { id: "a1", assetHash: SURVEY, title: "Survey" },
    { id: "a2", assetHash: SURVEY, title: "Survey, second site" },
  ],
  designId: "classic",
  paperSize: "a4",
  createdAt: NOW,
  lastChange: STAMP,
};

/** A payment of 100.00 against the document, for BT-113 and BT-115. */
const payments = [
  { id: "pay1", documentId: "doc2", amount: 10000, date: "2026-10-26", lastChange: STAMP },
];

const { creditFor: _, ...invoiceFields } = creditNote;
const invoice: IssuedDocument = { ...invoiceFields, kind: "invoice", number: "ACME-26-0002" };

describe("the EN 16931 mapping", () => {
  it("covers every term the CII mapping needs first", () => {
    const required = [
      "BT-1", "BT-2", "BT-3", "BT-5", "BT-9", "BT-25", "BT-27", "BT-31", "BT-44", "BT-48",
      "BT-84", "BT-129", "BT-130", "BT-131", "BT-146", "BT-151", "BT-152", "BG-5", "BG-8",
    ];
    const mapped = new Set(EN16931_MAPPING.map((m) => m.term));
    expect(required.filter((t) => !mapped.has(t))).toEqual([]);
  });

  it("lists each term once, mapped or with the reason it has no home", () => {
    const terms = [...EN16931_MAPPING, ...EN16931_UNMAPPED].map((m) => m.term);
    expect(terms.filter((t, i) => terms.indexOf(t) !== i)).toEqual([]);
    for (const u of EN16931_UNMAPPED) expect(u.reason.length, u.term).toBeGreaterThan(20);
  });

  it("resolves every mapped path on a sample document", () => {
    for (const doc of [creditNote, invoice]) {
      expect(DocumentSchema.safeParse(doc).success).toBe(true);
      const totals = computeTotals(doc, payments);
      for (const mapping of EN16931_MAPPING) {
        if (mapping.appliesTo !== undefined && mapping.appliesTo !== doc.kind) continue;
        const values = en16931Values(mapping, doc, totals);
        const where = `${mapping.term} on ${doc.kind}`;
        // A per-element term has one value per element of the array it walks.
        const each = mapping.path.indexOf("*");
        const walked = each < 0 ? undefined : (mapping.path[each - 1] as "lines" | "annexes");
        const expected = walked === undefined ? 1 : doc[walked].length;
        expect(values.length, where).toBe(expected);
        for (const v of values) expect(v, where).not.toBeUndefined();
      }
    }
  });

  it("gives the values an e-invoice would carry", () => {
    const totals = computeTotals(creditNote, payments);
    const value = (term: string) =>
      en16931Values(EN16931_MAPPING.find((m) => m.term === term)!, creditNote, totals);
    expect(value("BT-1")).toEqual(["ACME-26CN-0001"]);
    expect(value("BT-3")).toEqual(["381"]);
    const bt3 = EN16931_MAPPING.find((m) => m.term === "BT-3")!;
    expect(en16931Values(bt3, invoice, totals)).toEqual(["380"]);
    expect(value("BT-25")).toEqual(["ACME-26-0001"]);
    expect(value("BT-31")).toEqual(["FR40303265045"]);
    expect(value("BT-30")).toEqual(["30326504500018"]);
    expect(value("BT-32")).toEqual(["12345678"]);
    expect(value("BT-48")).toEqual(["GB123456789"]);
    expect(value("BT-84")).toEqual(["FR1420041010050500013M02606"]);
    expect(value("BT-129")).toEqual(["1.5", "1"]);
    expect(value("BT-130")).toEqual(["DAY", "C62"]);
    expect(value("BT-131")).toEqual([90000, 15000]);
    expect(value("BT-151")).toEqual(["S", "AE"]);
    expect(value("BT-152")).toEqual(["20", "0"]);
    expect(value("BT-113")).toEqual([10000]);
    expect(value("BT-115")).toEqual([totals.total - 10000]);
    expect(value("BT-123")).toEqual(["Survey", "Survey, second site"]);
    expect(value("BT-125")).toEqual([SURVEY, SURVEY]);
  });

  it("finds nothing, rather than throwing, where a document has no value", () => {
    const { buyer: _b, paymentAccount: _p, ...rest } = invoice;
    const bare: IssuedDocument = { ...rest, lines: [] };
    for (const mapping of EN16931_MAPPING) {
      const values = en16931Values(mapping, bare, computeTotals(bare, []));
      expect(values, mapping.term).toBeInstanceOf(Array);
    }
    const noBuyerVat = { ...invoice, buyer: { ...invoice.buyer!, taxIds: [] } };
    const bt48 = EN16931_MAPPING.find((m) => m.term === "BT-48")!;
    expect(en16931Values(bt48, noBuyerVat, computeTotals(noBuyerVat, []))).toEqual([]);
  });
});
