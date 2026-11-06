import { describe, expect, it } from "vitest";
import { BusinessSchema, type Business } from "../record/business";
import {
  DraftDocumentSchema,
  IssuedDocumentSchema,
  type DraftDocument,
  type IssuedDocument,
} from "../record/document";
import type { Line } from "../record/line";
import { computeTotals } from "../record/totals";
import { freezeIssuedRecord } from "../issued/issued";
import { creditNoteDraft } from "./creditNote";
import { allocateNumber, checkIssue, planIssue } from "./issue";
import { seriesReport } from "./report";
import {
  DEFAULT_TEMPLATE,
  defaultSeries,
  fiscalYearOf,
  formatNumber,
  nextSequence,
  parseTemplate,
  seriesProblem,
} from "./series";

const NOW = "2026-11-06T09:00:00.000Z";
const STAMP = { hlc: { ms: Date.parse(NOW), counter: 0 }, deviceId: "dev-a" };

function business(overrides: Partial<Business> = {}): Business {
  return {
    id: "biz1",
    legalName: "Atelier Nord SARL",
    address: { lines: ["12 rue de la Paix"], city: "Paris", country: "FR" },
    taxIds: [],
    bankAccounts: [],
    defaults: { currency: "EUR", language: "fr", designId: "classic", paperSize: "a4" },
    fiscalYearStart: { month: 1, day: 1 },
    numbering: { code: "ACME", series: [] },
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}

function line(id: string, overrides: Partial<Line> = {}): Line {
  return {
    id,
    title: "Site survey",
    quantity: "1",
    unit: "HUR",
    unitPrice: 10000,
    tax: { category: "S", rate: "20" },
    citations: [],
    custom: {},
    ...overrides,
  };
}

type DraftInvoice = Extract<DraftDocument, { kind: "invoice" }>;

function draft(overrides: Partial<DraftInvoice> = {}): DraftInvoice {
  return {
    id: "doc1",
    kind: "invoice",
    status: "draft",
    businessId: "biz1",
    seller: { name: "Atelier Nord SARL", address: { lines: [], country: "FR" }, taxIds: [] },
    buyer: { name: "Acme Industries", address: { lines: [], country: "DE" }, taxIds: [] },
    issueDate: "2026-11-06",
    currency: "EUR",
    language: "fr",
    columns: [],
    lines: [line("l1")],
    annexes: [],
    designId: "classic",
    paperSize: "a4",
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}

function issue(doc: DraftDocument, sequences: number[] = [], biz = business()): IssuedDocument {
  const plan = planIssue(doc, biz, sequences, STAMP);
  if (!plan.ok) throw new Error(JSON.stringify(plan.errors));
  return plan.document;
}

describe("fiscal years", () => {
  it("is the calendar year by default", () => {
    expect(fiscalYearOf("2026-01-01", { month: 1, day: 1 })).toBe(2026);
    expect(fiscalYearOf("2026-12-31", { month: 1, day: 1 })).toBe(2026);
  });

  it("is named by the calendar year it starts in", () => {
    const april = { month: 4, day: 1 };
    expect(fiscalYearOf("2026-03-31", april)).toBe(2025);
    expect(fiscalYearOf("2026-04-01", april)).toBe(2026);
    expect(fiscalYearOf("2027-01-15", april)).toBe(2026);
  });

  it("has none for a date that is not one", () => {
    expect(fiscalYearOf("26-1-1", { month: 1, day: 1 })).toBeUndefined();
  });
});

describe("number templates", () => {
  const parts = { code: "ACME", letter: undefined, fiscalYear: 2026, sequence: 1 };

  it("makes ACME-26-0001 by default, and the credit-note series ACME-26CN-0001", () => {
    expect(formatNumber(DEFAULT_TEMPLATE, parts)).toEqual({ ok: true, number: "ACME-26-0001" });
    const cn = defaultSeries("creditNote");
    expect(formatNumber(cn.template, { ...parts, letter: cn.letter })).toEqual({
      ok: true,
      number: "ACME-26CN-0001",
    });
    expect(formatNumber(DEFAULT_TEMPLATE, { ...parts, letter: "B", sequence: 42 })).toEqual({
      ok: true,
      number: "ACME-26B-0042",
    });
  });

  it("grows past the padding instead of wrapping", () => {
    expect(formatNumber(DEFAULT_TEMPLATE, { ...parts, sequence: 10000 })).toEqual({
      ok: true,
      number: "ACME-26-10000",
    });
  });

  it("refuses the number that would pass 16 characters, at the number it breaks on", () => {
    const biz = business({ numbering: { code: "ABCDEFGHIJ", series: [] } });
    const series = defaultSeries("invoice");
    // ABCDEFGHIJ-26-0001 is 18 characters.
    expect(seriesProblem(biz, series, 2026)).toMatch(/at most 16/);
    const ok = business({ numbering: { code: "ABCDEFG", series: [] } });
    expect(seriesProblem(ok, series, 2026, 9999)).toBeUndefined(); // ABCDEFG-26-9999: 15
    expect(seriesProblem(ok, series, 2026, 99999)).toBeUndefined(); // ABCDEFG-26-99999: 16
    expect(seriesProblem(ok, series, 2026, 100000)).toMatch(/at most 16/); // 17
  });

  it("refuses templates that could not number a series", () => {
    const err = (t: string) => {
      const r = parseTemplate(t);
      return r.ok ? undefined : r.error;
    };
    expect(err("{CODE}-{YY}-{SEQ:4}")).toBeUndefined();
    expect(err("{CODE}-{YYYY}-{SEQ}")).toBeUndefined();
    expect(err("{CODE}-{YY}")).toMatch(/exactly one \{SEQ\}/);
    expect(err("{CODE}-{SEQ:4}")).toMatch(/fiscal year/);
    expect(err("{CODE}-{YY}-{SEQ:4}-{SEQ}")).toMatch(/exactly one/);
    expect(err("{CODE}/{YY}-{SEQ}")).toMatch(/"\/" cannot be in a number/);
    expect(err("inv-{YY}-{SEQ}")).toMatch(/"i" cannot be/);
    expect(err("{FOO}-{YY}-{SEQ}")).toMatch(/Unknown token/);
    expect(err("{CODE-{YY}-{SEQ}")).toMatch(/unclosed/);
    expect(err("{CODE}-{YY}-{SEQ:12}")).toMatch(/1–9/);
  });

  it("refuses a series with a letter whose template drops it (two series would collide)", () => {
    const series = { id: "b", kind: "invoice" as const, letter: "B", template: "{CODE}-{YY}-{SEQ:4}" };
    expect(seriesProblem(business(), series, 2026)).toMatch(/no \{SERIES\}/);
  });

  it("needs the business's code", () => {
    const biz = business({ numbering: { series: [] } });
    expect(seriesProblem(biz, defaultSeries("invoice"), 2026)).toMatch(/no numbering code/);
  });

  it("allocates the highest issued + 1, never reusing a number", () => {
    expect(nextSequence([])).toBe(1);
    expect(nextSequence([1, 2, 3])).toBe(4);
    expect(nextSequence([3, 1])).toBe(4);
  });
});

describe("issuing", () => {
  it("numbers the first two invoices ACME-26-0001 and ACME-26-0002", () => {
    const first = issue(draft({ id: "a" }));
    const second = issue(draft({ id: "b" }), [first.sequence]);
    expect([first.number, second.number]).toEqual(["ACME-26-0001", "ACME-26-0002"]);
    expect(IssuedDocumentSchema.safeParse(first).success).toBe(true);
    expect(first).toMatchObject({ status: "issued", series: "invoice", fiscalYear: 2026, sequence: 1 });
  });

  it("restarts the sequence at the new fiscal year", () => {
    const dec = issue(draft({ id: "a", issueDate: "2026-12-31" }), [1, 2, 3]);
    // The caller passes the sequences of the document's own fiscal year: none yet in 2027.
    const jan = issue(draft({ id: "b", issueDate: "2027-01-01" }), []);
    expect(dec.number).toBe("ACME-26-0004");
    expect(jan.number).toBe("ACME-27-0001");
    expect(jan.fiscalYear).toBe(2027);
  });

  it("follows a fiscal year that starts in April", () => {
    const biz = business({ fiscalYearStart: { month: 4, day: 1 } });
    const march = issue(draft({ issueDate: "2027-03-31" }), [], biz);
    expect(march.number).toBe("ACME-26-0001");
    expect(march.fiscalYear).toBe(2026);
  });

  it("adds the default series to a business that had none, and uses one it has", () => {
    const plan = planIssue(draft(), business(), [], STAMP);
    expect(plan.ok && plan.business?.numbering.series).toEqual([defaultSeries("invoice")]);
    expect(plan.ok && BusinessSchema.safeParse(plan.business).success).toBe(true);

    const own = business({
      numbering: {
        code: "ACME",
        series: [{ id: "main", kind: "invoice", letter: "A", template: "{CODE}{YYYY}{SERIES}{SEQ:3}" }],
      },
    });
    const planned = planIssue(draft(), own, [7], STAMP);
    expect(planned.ok && planned.document.number).toBe("ACME2026A008");
    expect(planned.ok && planned.business).toBeUndefined();
  });

  it("lets freezeIssuedRecord make the record of what it issued", () => {
    const document = issue(draft());
    const record = freezeIssuedRecord({
      document,
      totals: computeTotals(document, []),
      design: { designId: "classic", design: {} },
      fonts: [],
      pdf: "a".repeat(64),
      appVersion: "0.1.0",
      issuedAt: NOW,
    });
    expect(record.ok).toBe(true);
  });

  it("checks what EN 16931 needs, and says where", () => {
    const paths = (doc: DraftDocument, biz = business()) =>
      checkIssue(doc, biz).errors.map((e) => e.path);
    expect(paths(draft())).toEqual([]);
    const { buyer: _b, ...noBuyer } = draft();
    expect(paths(noBuyer)).toEqual(["buyer"]);
    expect(
      paths(
        draft({
          seller: { name: " ", address: { lines: [] }, taxIds: [] },
          buyer: { name: "Acme", address: { lines: [] }, taxIds: [] },
        }),
      ),
    ).toEqual(["seller.name", "seller.address.country", "buyer.address.country"]);
    expect(paths(draft({ lines: [] }))).toEqual(["lines"]);
    expect(paths(draft({ lines: [line("l1", { title: "" })] }))).toEqual(["lines.0.title"]);
    expect(paths(draft({ lines: [line("l1", { tax: { category: "S", rate: "0" } })] }))).toEqual([
      "lines.0.tax",
    ]);
    expect(paths(draft({ lines: [line("l1", { tax: { category: "AE", rate: "20" } })] }))).toEqual([
      "lines.0.tax",
    ]);
    expect(paths(draft(), business({ numbering: { series: [] } }))).toEqual(["business.numbering.code"]);
    expect(paths(draft({ deletedAt: NOW }))).toEqual(["deletedAt"]);
  });

  it("applies the saved-account rules to the account the document prints", () => {
    const account = { id: "acc", holder: "Atelier Nord", iban: "FR14 2004 1010 0505 0001 3M02 606" };
    expect(checkIssue(draft({ paymentAccount: account }), business()).errors[0]?.path).toBe(
      "paymentAccount",
    );
    const fixed = { ...account, iban: "FR1420041010050500013M02606" };
    expect(checkIssue(draft({ paymentAccount: fixed }), business()).errors).toEqual([]);
  });

  it("only warns about an email that does not look like one", () => {
    const doc = draft({
      buyer: {
        name: "Acme",
        address: { lines: [], country: "DE" },
        taxIds: [],
        contact: { email: "billing@acme" },
      },
    });
    const check = checkIssue(doc, business());
    expect(check.errors).toEqual([]);
    expect(check.warnings.map((w) => w.path)).toEqual(["buyer.contact.email"]);
  });

  it("asks only for a number and a line under the basic rules", () => {
    const { buyer: _b, ...noBuyer } = draft({ lines: [line("l1", { title: "" })] });
    expect(checkIssue(noBuyer, business(), "basic").errors).toEqual([]);
    expect(checkIssue({ ...noBuyer, lines: [] }, business(), "basic").errors.map((e) => e.path)).toEqual(
      ["lines"],
    );
  });

  it("refuses a record its schema refuses, as one error", () => {
    const check = checkIssue({ ...draft(), currency: "XXQ" } as never, business());
    expect(check.errors).toHaveLength(1);
    expect(check.errors[0]!.message).toMatch(/Not a draft/);
  });

  it("allocates from what the caller read: two issues from the same state get the same number", () => {
    // Storage's unique index refuses the second (contract suite); the engine
    // retries with the sequences re-read.
    const a = allocateNumber(draft(), business(), [1]);
    const b = allocateNumber(draft({ id: "x" }), business(), [1]);
    expect(a.ok && a.allocation.number).toBe("ACME-26-0002");
    expect(b.ok && b.allocation.number).toBe("ACME-26-0002");
    const retry = allocateNumber(draft({ id: "x" }), business(), [1, 2]);
    expect(retry.ok && retry.allocation.number).toBe("ACME-26-0003");
  });
});

describe("credit notes", () => {
  const invoice = issue(
    draft({
      lines: [
        line("l1", { quantity: "3", unitPrice: 10000 }),
        line("l2", { quantity: "1", unitPrice: 5000, tax: { category: "S", rate: "10" } }),
      ],
      discount: { kind: "fixed", amount: 1500 },
      dueDate: "2026-12-06",
      terms: { kind: "preset", preset: "net30" },
    }),
  );
  const opts = { id: "cn1", issueDate: "2026-11-20", createdAt: NOW, lastChange: STAMP };

  it("reverses the whole invoice with positive amounts (EN 16931's convention)", () => {
    const r = creditNoteDraft(invoice, opts);
    if (!r.ok) throw new Error(r.error);
    expect(DraftDocumentSchema.safeParse(r.draft).success).toBe(true);
    expect(r.draft).toMatchObject({
      kind: "creditNote",
      status: "draft",
      creditFor: { documentId: invoice.id, number: "ACME-26-0001", issueDate: invoice.issueDate },
      issueDate: "2026-11-20",
    });
    expect(r.draft).not.toHaveProperty("dueDate");
    expect(r.draft).not.toHaveProperty("terms");
    expect(computeTotals(r.draft, []).total).toBe(computeTotals(invoice, []).total);
    expect(computeTotals(r.draft, []).total).toBeGreaterThan(0);
  });

  it("credits part of it, with the discount the credited quantities were given", () => {
    const r = creditNoteDraft(invoice, { ...opts, selection: [{ lineId: "l1", quantity: "1" }] });
    if (!r.ok) throw new Error(r.error);
    const shares = computeTotals(invoice, []).lines;
    // l1's share of the 15.00 discount, for one of its three units.
    expect(r.draft.discount).toEqual({ kind: "fixed", amount: Math.round(shares[0]!.discountShare / 3) });
    expect(r.draft.lines.map((l) => [l.id, l.quantity])).toEqual([["l1", "1"]]);
  });

  it("is numbered in its own series when issued", () => {
    const r = creditNoteDraft(invoice, opts);
    if (!r.ok) throw new Error(r.error);
    expect(issue(r.draft).number).toBe("ACME-26CN-0001");
  });

  it("refuses to credit more than was invoiced, or a line the invoice does not have", () => {
    const more = creditNoteDraft(invoice, { ...opts, selection: [{ lineId: "l2", quantity: "1.5" }] });
    expect(more).toEqual({ ok: false, error: "Line 2: at most 1 can be credited" });
    const none = creditNoteDraft(invoice, { ...opts, selection: [{ lineId: "zz", quantity: "1" }] });
    expect(none.ok).toBe(false);
    const draftOnly = creditNoteDraft(draft() as never, opts);
    expect(draftOnly.ok).toBe(false);
  });
});

describe("the gap report", () => {
  it("lists each series and year, with any gap or out-of-order date", () => {
    const a = issue(draft({ id: "a", issueDate: "2026-02-01" }), []);
    const b = issue(draft({ id: "b", issueDate: "2026-01-15" }), [1]);
    const d = issue(draft({ id: "d", issueDate: "2026-03-01" }), [1, 2, 3]);
    const next = issue(draft({ id: "n", issueDate: "2027-01-02" }), []);
    expect(seriesReport([d, a, b, next])).toEqual([
      {
        businessId: "biz1",
        series: "invoice",
        fiscalYear: 2026,
        count: 3,
        first: "ACME-26-0001",
        last: "ACME-26-0004",
        gaps: [3],
        outOfOrder: [
          {
            number: "ACME-26-0002",
            issueDate: "2026-01-15",
            previous: { number: "ACME-26-0001", issueDate: "2026-02-01" },
          },
        ],
      },
      {
        businessId: "biz1",
        series: "invoice",
        fiscalYear: 2027,
        count: 1,
        first: "ACME-27-0001",
        last: "ACME-27-0001",
        gaps: [],
        outOfOrder: [],
      },
    ]);
  });
});
