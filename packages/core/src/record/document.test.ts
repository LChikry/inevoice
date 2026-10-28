import { describe, expect, expectTypeOf, it } from "vitest";
import type { z } from "zod";
import {
  DocumentSchema,
  DraftDocumentSchema,
  IssuedDocumentSchema,
  type CreditReference,
  type Document,
  type DraftDocument,
  type IssuedDocument,
} from "./document";
import type { Line } from "./line";
import { MAX_AMOUNT } from "./scalars";

const NOW = "2026-10-25T09:00:00.000Z";
const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };
const SURVEY = "a".repeat(64);
const PLAN = "b".repeat(64);

function line(partial: Partial<Line> = {}): Line {
  return {
    id: "l1",
    title: "Site survey",
    quantity: "1",
    unit: "HUR",
    unitPrice: 10000,
    tax: { category: "S", rate: "20" },
    citations: [],
    custom: {},
    ...partial,
  };
}

type DraftInvoice = Extract<DraftDocument, { kind: "invoice" }>;
type IssuedInvoice = Extract<IssuedDocument, { kind: "invoice" }>;

function draftInvoice(overrides: Partial<DraftInvoice> = {}): DraftInvoice {
  return {
    id: "doc1",
    kind: "invoice",
    status: "draft",
    businessId: "biz1",
    seller: {
      name: "Atelier Nord SARL",
      address: { lines: ["12 rue de la Paix"], city: "Paris", postalCode: "75002", country: "FR" },
      taxIds: [{ scheme: "vat", value: "FR40303265045" }],
    },
    issueDate: "2026-10-25",
    currency: "EUR",
    language: "fr",
    columns: [],
    lines: [line()],
    annexes: [],
    designId: "classic",
    paperSize: "a4",
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}

function issuedInvoice(overrides: Partial<IssuedInvoice> = {}): IssuedInvoice {
  const { deletedAt: _, ...draft } = draftInvoice();
  return {
    ...draft,
    status: "issued",
    number: "ACME-26-0001",
    series: "s-inv",
    fiscalYear: 2026,
    sequence: 1,
    ...overrides,
  };
}

const credit: CreditReference = {
  documentId: "doc0",
  number: "ACME-26-0007",
  issueDate: "2026-09-30",
};

const issues = (schema: z.ZodType, raw: unknown) => {
  const r = schema.safeParse(raw);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};
/** Issues `DocumentSchema` reports for `raw`. */
const check = (raw: unknown) => issues(DocumentSchema, raw);

describe("a draft", () => {
  it("is what a fresh document is: no client, no due date, an untitled line", () => {
    expect(issues(DraftDocumentSchema, draftInvoice({ lines: [line({ title: "" })] }))).toEqual([]);
  });

  it("holds a buyer being typed by hand, and one copied from a client", () => {
    const typed = { name: "", address: { lines: [] }, taxIds: [] };
    expect(issues(DocumentSchema, draftInvoice({ buyer: typed }))).toEqual([]);
    const linked = { ...typed, name: "Acme", clientId: "cli1" };
    expect(issues(DocumentSchema, draftInvoice({ buyer: linked }))).toEqual([]);
  });

  it("has no number: numbers are assigned when a document is issued", () => {
    for (const key of ["number", "series", "fiscalYear", "sequence"]) {
      const withIt = { ...draftInvoice(), [key]: issuedInvoice()[key as keyof IssuedInvoice] };
      expect(issues(DocumentSchema, withIt), key).not.toEqual([]);
    }
  });

  it("can be deleted, leaving a tombstone", () => {
    expect(issues(DocumentSchema, draftInvoice({ deletedAt: NOW }))).toEqual([]);
  });
});

// New in M3 (D4): a document converted from v2 keeps the v2 invoice's number
// and status as provenance — never as a v3 number, which only issuing gives.
describe("provenance", () => {
  const fromV2 = { from: "v2", number: "AI-001", status: "final" } as const;

  it("keeps a v2 invoice's number and status on the draft it became", () => {
    expect(check(draftInvoice({ provenance: fromV2 }))).toEqual([]);
    expect(check(draftInvoice({ provenance: { from: "v2", status: "draft" } }))).toEqual([]);
  });

  it("holds the v2 number as it was typed, which no v3 number need resemble", () => {
    const typed = { ...fromV2, number: "facture n° 12 / mars" };
    expect(check(draftInvoice({ provenance: typed }))).toEqual([]);
  });

  it("is not a number: a draft with provenance still has none", () => {
    const doc = draftInvoice({ provenance: fromV2 });
    expect(DocumentSchema.parse(doc)).not.toHaveProperty("number");
    expect(check({ ...doc, number: "AI-001" })).not.toEqual([]);
  });

  it("stays on the document once it is issued", () => {
    expect(check(issuedInvoice({ provenance: fromV2 }))).toEqual([]);
  });

  it("names only what it knows", () => {
    expect(check(draftInvoice({ provenance: { ...fromV2, status: "sent" } as never }))).not.toEqual([]);
    expect(check(draftInvoice({ provenance: { ...fromV2, from: "v1" } as never }))).not.toEqual([]);
    expect(check(draftInvoice({ provenance: { ...fromV2, acronym: "AI" } as never }))).not.toEqual([]);
  });
});

describe("the payment account on a document", () => {
  it("holds what the page can hold while it is typed or pasted", () => {
    const accounts = {
      "an IBAN being typed": { id: "a", holder: "Sam", iban: "FR76300060000112345678" },
      "no holder yet": { id: "a", holder: "", iban: "FR1420041010050500013M02606" },
      "a bank name and SWIFT only": { id: "a", holder: "Sam", bankName: "BMCE", bic: "BMCEMAMC" },
      "an IBAN with spaces": { id: "a", holder: "Sam", iban: "FR14 2004 1010 0505 0001 3M02 606" },
      "a RIB with spaces": { id: "a", holder: "Sam", rib: "011 519 0000012050005349 21" },
    };
    for (const [what, paymentAccount] of Object.entries(accounts)) {
      expect(check({ ...draftInvoice(), paymentAccount }), what).toEqual([]);
    }
  });

  it("still refuses what no editor produces", () => {
    const unknownKey = { id: "a", holder: "Sam", swift: "X" };
    expect(check({ ...draftInvoice(), paymentAccount: unknownKey })).not.toEqual([]);
    expect(check({ ...draftInvoice(), paymentAccount: { holder: "Sam" } })).not.toEqual([]);
  });
});

describe("an issued document", () => {
  it("carries its number, series, fiscal year and sequence", () => {
    expect(issues(IssuedDocumentSchema, issuedInvoice())).toEqual([]);
    expect(issues(DocumentSchema, issuedInvoice())).toEqual([]);
    for (const key of ["number", "series", "fiscalYear", "sequence"] as const) {
      const { [key]: _, ...without } = issuedInvoice();
      expect(check(without), key).toEqual([expect.stringMatching(new RegExp(key))]);
    }
  });

  it("is numbered within the limits every jurisdiction accepts: A–Z 0–9 -, 16 at most", () => {
    for (const number of ["ACME-26-0001", "ACME-26B-0001", "ACME-26CN-0001", "X1"]) {
      expect(issues(DocumentSchema, issuedInvoice({ number })), number).toEqual([]);
    }
    const refused = ["acme-26-0001", "ACME_26_0001", "ACME 26 0001", "ACME-2026-0000001", ""];
    for (const number of refused) {
      expect(issues(DocumentSchema, issuedInvoice({ number })), number).toEqual([
        expect.stringMatching(/^number/),
      ]);
    }
  });

  it("is a number, not punctuation: a letter or digit at each end and no double hyphen", () => {
    for (const number of ["-", "----", "-ACME-0001", "ACME-0001-", "ACME--0001"]) {
      expect(issues(DocumentSchema, issuedInvoice({ number })), number).toEqual([
        expect.stringMatching(/^number/),
      ]);
    }
    expect(issues(DocumentSchema, issuedInvoice({ number: "0" }))).toEqual([]);
  });

  it("has a real fiscal year and a sequence that starts at 1", () => {
    expect(issues(DocumentSchema, issuedInvoice({ sequence: 0 }))).not.toEqual([]);
    expect(issues(DocumentSchema, issuedInvoice({ sequence: 1.5 }))).not.toEqual([]);
    expect(issues(DocumentSchema, issuedInvoice({ fiscalYear: 26 }))).not.toEqual([]);
  });

  it("is never deleted: it has no tombstone", () => {
    const deleted = { ...issuedInvoice(), deletedAt: NOW };
    expect(issues(DocumentSchema, deleted)).toEqual([expect.stringMatching(/deletedAt/)]);
  });

  it("can still hold what only a jurisdiction requires, which issuing checks", () => {
    // No buyer and an untitled line: EN 16931 refuses both (BR-07, BR-25); a
    // US invoice may have either. The rules of the active jurisdiction decide
    // at issue; the schema does not pretend to know them.
    expect(issues(DocumentSchema, issuedInvoice({ lines: [line({ title: "" })] }))).toEqual([]);
  });
});

describe("credit notes", () => {
  it("say which issued invoice they correct", () => {
    const note = { ...draftInvoice(), kind: "creditNote", creditFor: credit };
    expect(issues(DocumentSchema, note)).toEqual([]);
    expect(check({ ...issuedInvoice(), kind: "creditNote", creditFor: credit })).toEqual([]);
  });

  it("cannot lack the reference, and an invoice cannot have one", () => {
    expect(issues(DocumentSchema, { ...draftInvoice(), kind: "creditNote" })).toEqual([
      expect.stringMatching(/^creditFor/),
    ]);
    expect(issues(DocumentSchema, { ...draftInvoice(), creditFor: credit })).toEqual([
      expect.stringMatching(/creditFor/),
    ]);
  });

  it("do not credit themselves", () => {
    const self = {
      ...draftInvoice(),
      kind: "creditNote",
      creditFor: { ...credit, documentId: "doc1" },
    };
    expect(issues(DocumentSchema, self)).toEqual([expect.stringMatching(/^creditFor.documentId/)]);
  });
});

describe("what no field can check on its own", () => {
  it("line ids, column ids and annexes are unique within the document", () => {
    const twoLines = draftInvoice({ lines: [line(), line()] });
    expect(issues(DocumentSchema, twoLines)).toEqual([expect.stringMatching(/^lines.1: .*l1/)]);
    const col = { id: "hours", name: "Hours", type: "duration" } as const;
    expect(issues(DocumentSchema, draftInvoice({ columns: [col, col] }))).toEqual([
      expect.stringMatching(/^columns.1: .*hours/),
    ]);
    const annex = { id: "a1", assetHash: SURVEY, title: "Survey" };
    expect(check(draftInvoice({ annexes: [annex, { ...annex, assetHash: PLAN }] }))).toEqual([
      expect.stringMatching(/^annexes.1: .*a1/),
    ]);
  });

  it("can attach the same file twice, under two titles", () => {
    // Two annexes are two citations' targets, even when the PDF is the same
    // bytes; v2 allows it, so an import from v2 must too.
    const annexes = [
      { id: "a1", assetHash: SURVEY, title: "Survey — site A" },
      { id: "a2", assetHash: SURVEY, title: "Survey — site B" },
    ];
    expect(check(draftInvoice({ annexes, lines: [line({ citations: ["a2"] })] }))).toEqual([]);
  });

  it("a line cites only annexes the document has, by id, each once", () => {
    const annexes = [{ id: "a1", assetHash: SURVEY, title: "Survey" }];
    expect(check(draftInvoice({ annexes, lines: [line({ citations: ["a1"] })] }))).toEqual([]);
    expect(check(draftInvoice({ annexes, lines: [line({ citations: ["a9"] })] }))).toEqual([
      expect.stringMatching(/^lines.0.citations.0: .*a9/),
    ]);
    const twice = line({ citations: ["a1", "a1"] });
    expect(issues(DocumentSchema, draftInvoice({ annexes, lines: [twice] }))).toEqual([
      expect.stringMatching(/^lines.0.citations.1/),
    ]);
  });

  it("custom cells belong to a column and hold that column's type", () => {
    const columns = [
      { id: "hours", name: "Hours", type: "duration" },
      { id: "rate", name: "Rate", type: "money" },
      { id: "done", name: "Done on", type: "date" },
    ] as const;
    const good = line({ custom: { hours: 5400, rate: 9000, done: "2026-10-20" } });
    expect(check(draftInvoice({ columns: [...columns], lines: [good] }))).toEqual([]);
    const bad = line({ custom: { hours: "1:30", rate: 12.5, done: "2026-02-30", gone: "x" } });
    expect(issues(DocumentSchema, draftInvoice({ columns: [...columns], lines: [bad] }))).toEqual([
      expect.stringMatching(/^lines.0.custom.hours: Not a duration/),
      expect.stringMatching(/^lines.0.custom.rate: Not a money/),
      expect.stringMatching(/^lines.0.custom.done: Not a date/),
      expect.stringMatching(/^lines.0.custom.gone: No column/),
    ]);
  });

  it("every amount the document computes stays within ±10^15 minor units", () => {
    // Exactly at the bound: 10 lines of 10^14 make a subtotal of 10^15.
    const atBound = Array.from({ length: 10 }, (_, i) =>
      line({ id: `l${i}`, unitPrice: MAX_AMOUNT / 10, tax: { category: "Z", rate: "0" } }),
    );
    expect(issues(DocumentSchema, draftInvoice({ lines: atBound }))).toEqual([]);
    // One minor unit over.
    const over = [...atBound, line({ id: "l10", unitPrice: 1, tax: { category: "Z", rate: "0" } })];
    expect(issues(DocumentSchema, draftInvoice({ lines: over }))).toEqual([
      expect.stringMatching(/^lines: The subtotal is beyond/),
    ]);
    // A single line whose amount passes it, though each field is within its own bound.
    const big = line({ unitPrice: MAX_AMOUNT, quantity: "2", tax: { category: "Z", rate: "0" } });
    expect(issues(DocumentSchema, draftInvoice({ lines: [big] }))).toEqual([
      expect.stringMatching(/^lines.0: The line's amount is beyond/),
    ]);
  });
});

describe("payments (R11)", () => {
  it("are not part of the document: an issued one is frozen, and payments arrive after", () => {
    expect(check(draftInvoice())).toEqual([]);
    expect(check({ ...draftInvoice(), payments: [] })).toEqual([expect.stringMatching(/payments/)]);
  });
});

describe("clock stamps (R10)", () => {
  it("every document carries the stamp of its last change, and no second updatedAt", () => {
    for (const doc of [draftInvoice(), issuedInvoice()]) {
      const { lastChange: _, ...unstamped } = doc;
      expect(check(doc), doc.status).toEqual([]);
      expect(check(unstamped), doc.status).toEqual([expect.stringMatching(/lastChange/)]);
      expect(check({ ...doc, updatedAt: NOW }), doc.status).not.toEqual([]);
    }
  });
});

describe("reserved keys", () => {
  it("reports a custom cell keyed __proto__ instead of dropping it", () => {
    // JSON.parse makes "__proto__" an own key; a parser that copies keys by
    // assignment loses it without a word.
    const cell = '"custom":{"__proto__":"x"}';
    const json = JSON.stringify(draftInvoice()).replace('"custom":{}', cell);
    const raw = JSON.parse(json);
    expect(Object.keys(raw.lines[0].custom)).toEqual(["__proto__"]);
    expect(check(raw)).toEqual([expect.stringMatching(/^lines.0.custom/)]);
  });

  it("refuses a column whose id no patch could address", () => {
    const columns = [{ id: "constructor", name: "C", type: "text" }];
    expect(check({ ...draftInvoice(), columns })).toEqual([expect.stringMatching(/^columns.0.id/)]);
  });
});

describe("structure", () => {
  it("refuses keys it does not know, so v2 records are not mistaken for v3", () => {
    expect(issues(DocumentSchema, { ...draftInvoice(), slots: {} })).not.toEqual([]);
    expect(issues(DocumentSchema, { ...draftInvoice(), schemaVersion: 2 })).not.toEqual([]);
  });

  it("keeps the thank-you line's three states apart", () => {
    // Absent: the localised default prints. "": the user removed it. Text: that text.
    for (const thankYou of ["", "Merci !"]) {
      const parsed = DocumentSchema.parse(draftInvoice({ thankYou }));
      expect(parsed.thankYou).toBe(thankYou);
    }
    expect("thankYou" in DocumentSchema.parse(draftInvoice())).toBe(false);
  });

  it("survives JSON unchanged", () => {
    const doc: Document = issuedInvoice({
      buyer: {
        clientId: "cli1",
        name: "Acme Ltd",
        address: { lines: ["1 Main St"], country: "GB" },
        taxIds: [{ scheme: "vat", value: "GB123456789" }],
      },
      dueDate: "2026-11-24",
      terms: { kind: "preset", preset: "net30" },
      discount: { kind: "percent", rate: "5.5" },
      annexes: [{ id: "a1", assetHash: SURVEY, title: "Survey" }],
      lines: [line({ quantity: "1.25", citations: ["a1"] })],
      showTax: true,
    });
    const roundTripped = DocumentSchema.parse(JSON.parse(JSON.stringify(doc)));
    expect(roundTripped).toEqual(doc);
  });
});

describe("the types say what the schema says", () => {
  it("parse to the hand-written types, and accept them", () => {
    expectTypeOf<z.output<typeof DocumentSchema>>().toExtend<Document>();
    expectTypeOf<Document>().toExtend<z.input<typeof DocumentSchema>>();
    expectTypeOf<z.output<typeof DraftDocumentSchema>>().toExtend<DraftDocument>();
    expectTypeOf<z.output<typeof IssuedDocumentSchema>>().toExtend<IssuedDocument>();
  });

  it("make the impossible documents unwritable", () => {
    // Each line below fails to compile; `pnpm typecheck` checks that it still does.
    // @ts-expect-error a draft has no number
    const numberedDraft: DraftDocument = { ...draftInvoice(), number: "ACME-26-0001" };
    const { number: _, ...unnumbered } = issuedInvoice();
    // @ts-expect-error an issued document has a number
    const unnumberedIssued: IssuedDocument = unnumbered;
    // @ts-expect-error an issued document is never deleted
    const deletedIssued: IssuedDocument = { ...issuedInvoice(), deletedAt: NOW };
    // @ts-expect-error an invoice does not credit anything
    const creditingInvoice: Document = { ...draftInvoice(), creditFor: credit };
    // @ts-expect-error a credit note says what it credits
    const unanchoredNote: Document = { ...draftInvoice(), kind: "creditNote" };
    const all = [numberedDraft, unnumberedIssued, deletedIssued, creditingInvoice, unanchoredNote];
    expect(all).toHaveLength(5);
  });
});
