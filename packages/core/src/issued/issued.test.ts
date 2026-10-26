import { enablePatches, produce } from "immer";
import { describe, expect, it } from "vitest";
import type { IssuedDocument } from "../record/document";
import { computeTotals } from "../record/totals";
import {
  freezeIssuedRecord,
  IssuedRecordSchema,
  parseIssuedRecord,
  type IssuedRecord,
  type IssuedRecordData,
} from "./issued";

enablePatches();

const PDF = "c".repeat(64);
const INTER = "d".repeat(64);
const NOTO = "e".repeat(64);
const NOW = "2026-10-25T09:00:00.000Z";
const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };

function issuedDocument(): IssuedDocument {
  return {
    id: "doc1",
    kind: "invoice",
    status: "issued",
    number: "ACME-26-0001",
    series: "s-inv",
    fiscalYear: 2026,
    sequence: 1,
    businessId: "biz1",
    seller: { name: "Atelier Nord SARL", address: { lines: [], country: "FR" }, taxIds: [] },
    issueDate: "2026-10-25",
    currency: "EUR",
    language: "fr",
    columns: [],
    lines: [
      {
        id: "l1",
        title: "Site survey",
        quantity: "1.5",
        unit: "HUR",
        unitPrice: 9000,
        tax: { category: "S", rate: "20" },
        citations: [],
        custom: {},
      },
    ],
    annexes: [],
    designId: "classic",
    paperSize: "a4",
    createdAt: NOW,
    lastChange: STAMP,
  };
}

/** A payment of 50.00 recorded before issue, so the PDF printed "Paid 50.00". */
const PAID_BEFORE_ISSUE = [
  { id: "pay1", documentId: "doc1", amount: 5000, date: "2026-10-20", lastChange: STAMP },
];

function data(): IssuedRecordData {
  const document = issuedDocument();
  return {
    document,
    // 1.5 h × 90.00 = 135.00, VAT 20% 27.00, total 162.00; paid 50.00, due 112.00.
    totals: computeTotals(document, PAID_BEFORE_ISSUE),
    design: {
      designId: "classic",
      design: { theme: { accent: "#0a5" }, blocks: [{ type: "text" }] },
    },
    fonts: [INTER, NOTO],
    pdf: PDF,
    appVersion: "0.1.0",
    issuedAt: NOW,
  };
}

/** The record for `d`, which the test expects to be valid. */
function mint(d: unknown = data()): IssuedRecord {
  const result = freezeIssuedRecord(d as IssuedRecordData);
  if (!result.ok) throw new Error(result.error);
  return result.record;
}

describe("freezeIssuedRecord", () => {
  it("freezes the record all the way down", () => {
    const record = mint();
    const reachable = [
      record,
      record.document,
      record.document.lines,
      record.document.lines[0],
      record.document.lines[0]!.tax,
      record.document.seller.address.lines,
      record.totals,
      record.totals.lines,
      record.design,
      record.design.design,
      record.fonts,
    ];
    for (const value of reachable) expect(Object.isFrozen(value)).toBe(true);
  });

  it("refuses a write at runtime, not only in the type", () => {
    const record = mint();
    // Module code is strict mode, where writing a frozen property throws.
    expect(() => {
      (record.document as { number: string }).number = "ACME-26-0002";
    }).toThrow(TypeError);
    expect(() => {
      (record.fonts as string[]).push(PDF);
    }).toThrow(TypeError);
    expect(record.document.number).toBe("ACME-26-0001");
  });

  it("owns what it froze: the caller's objects stay theirs, and stay mutable", () => {
    const input = data();
    const record = mint(input);
    input.document.lines[0]!.title = "Changed afterwards";
    expect(record.document.lines[0]!.title).toBe("Site survey");
    expect(Object.isFrozen(input.document)).toBe(false);
  });

  it("is readonly in the type, all the way down", () => {
    const record = mint();
    const attempts = () => {
      // @ts-expect-error the number is readonly
      record.document.number = "X";
      // @ts-expect-error a line inside the document is readonly
      record.document.lines[0]!.title = "X";
      // @ts-expect-error arrays are readonly
      record.fonts.push(PDF);
    };
    expect(attempts).toThrow(TypeError);
  });

  it("cannot be written as a literal: only the two functions mint one (R1)", () => {
    const d = data();
    // @ts-expect-error an object with an issued record's fields is not an issued record
    const forged: IssuedRecord = { ...d, fonts: [...d.fonts], totals: d.totals };
    expect(IssuedRecordSchema.safeParse(forged).success).toBe(true);
  });

  it("refuses what parseIssuedRecord refuses (R1)", () => {
    // Every field wrong: the reviewer's probe, which used to freeze happily.
    const bad = {
      ...data(),
      design: { designId: "other", design: {} },
      fonts: [INTER, INTER],
      pdf: "not-a-hash",
      appVersion: "latest",
      issuedAt: "yesterday",
    };
    const frozen = freezeIssuedRecord(bad);
    const parsed = parseIssuedRecord(bad);
    expect(frozen.ok).toBe(false);
    expect(frozen).toEqual(parsed);
  });

  it("refuses a document whose amounts pass the bound (R1)", () => {
    const d = data();
    d.document.lines[0] = { ...d.document.lines[0]!, unitPrice: 1e15, quantity: "2" };
    expect(freezeIssuedRecord(d).ok).toBe(false);
  });

  it("accepts an immer draft, and leaves nothing that refers to it (R1)", () => {
    let record: IssuedRecord | undefined;
    const base = data();
    produce(base, (draft) => {
      const result = freezeIssuedRecord(draft);
      if (result.ok) record = result.record;
    });
    // The producer has finished and revoked its drafts; the record is plain data.
    expect(record?.document.lines[0]!.title).toBe("Site survey");
    expect(Object.isFrozen(record?.document.lines[0])).toBe(true);
  });
});

describe("IssuedRecordSchema", () => {
  const issues = (raw: unknown) => {
    const r = IssuedRecordSchema.safeParse(raw);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  };

  it("accepts a complete record", () => {
    expect(issues(data())).toEqual([]);
  });

  it("holds an issued document only", () => {
    const { number: _n, series: _s, fiscalYear: _f, sequence: _q, ...rest } = issuedDocument();
    expect(issues({ ...data(), document: { ...rest, status: "draft" } })).not.toEqual([]);
  });

  it("freezes the design the document names, not another", () => {
    const other = { ...data(), design: { designId: "columns", design: {} } };
    expect(issues(other)).toEqual([expect.stringMatching(/^design.designId: .*columns/)]);
  });

  it("names the PDF and fonts by hash, each font once", () => {
    expect(issues({ ...data(), pdf: "survey.pdf" })).toEqual([expect.stringMatching(/^pdf/)]);
    expect(issues({ ...data(), fonts: [INTER, INTER] })).toEqual([
      expect.stringMatching(/^fonts.1/),
    ]);
  });

  it("records the app version as semver", () => {
    for (const v of ["0.1.0", "1.2.3-alpha.1", "1.0.0+build.5"]) {
      expect(issues({ ...data(), appVersion: v }), v).toEqual([]);
    }
    for (const v of ["", "v1.0.0", "1.0", "latest"]) {
      const refused = [expect.stringMatching(/^appVersion/)];
      expect(issues({ ...data(), appVersion: v }), v).toEqual(refused);
    }
  });
});

describe("the issued record's totals (R2)", () => {
  const issues = (raw: unknown) => {
    const r = IssuedRecordSchema.safeParse(raw);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  };

  it("are frozen with it, as printed — paid included", () => {
    const record = mint();
    expect(record.totals.total).toBe(16200);
    expect(record.totals.paid).toBe(5000);
    expect(record.totals.balanceDue).toBe(11200);
  });

  it("must be today's totals of the document when it is frozen", () => {
    // Consistent with themselves, one minor unit off what the rules give.
    const d = data();
    const [line] = d.totals.lines;
    const shifted = {
      ...d.totals,
      lines: [{ ...line!, amount: line!.amount + 1, taxBase: line!.taxBase + 1 }],
      subtotal: d.totals.subtotal + 1,
      total: d.totals.total + 1,
      balanceDue: d.totals.balanceDue + 1,
    };
    expect(issues({ ...d, totals: shifted })).toEqual([]);
    const frozen = freezeIssuedRecord({ ...d, totals: shifted });
    expect(frozen.ok).toBe(false);
    if (!frozen.ok) expect(frozen.error).toMatch(/^totals.lines.0.amount: /);
  });

  it("still load when today's rules would compute them differently (S1)", () => {
    // Issued under a rule that rounds a negative half away from zero (−1.5 →
    // −2) where today's rounds it up (−1.5 → −1): the stored totals are what
    // the PDF printed, and loading must not recompute them.
    const base = issuedDocument().lines[0]!;
    const tax = { category: "S", rate: "10" } as const;
    const document = {
      ...issuedDocument(),
      lines: [
        { ...base, quantity: "1", unitPrice: 10000, tax },
        { ...base, id: "l2", quantity: "1", unitPrice: -15, tax },
      ],
    } as IssuedDocument;
    const today = computeTotals(document, []);
    expect(today.lines.map((l) => l.tax)).toEqual([1000, -1]);
    const thenRule = {
      ...today,
      lines: [today.lines[0]!, { ...today.lines[1]!, tax: -2 }],
      taxAmount: today.taxAmount - 1,
      total: today.total - 1,
      balanceDue: today.balanceDue - 1,
    };
    const stored = JSON.parse(JSON.stringify({ ...data(), document, totals: thenRule }));
    const loaded = parseIssuedRecord(stored);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.record.totals.taxAmount).toBe(998);
    // Freezing it today would be refused: issuing uses today's rules.
    expect(freezeIssuedRecord(stored).ok).toBe(false);
  });

  it("are checked on load against themselves, not against today's rules", () => {
    const d = data();
    const t = d.totals;
    const [line] = t.lines;
    // Each case breaks one rule and keeps the rest (the total and the balance
    // moved along with the sum they follow).
    const up = { total: t.total + 1, balanceDue: t.balanceDue + 1 };
    const cases: Array<[string, unknown]> = [
      ["lines", { ...t, lines: [] }],
      ["subtotal", { ...t, subtotal: t.subtotal + 1, ...up }],
      ["lines.0.taxBase", { ...t, lines: [{ ...line!, taxBase: line!.taxBase + 1 }] }],
      ["taxAmount", { ...t, taxAmount: t.taxAmount + 1, ...up }],
      ["total", { ...t, total: t.total + 1, balanceDue: t.balanceDue + 1 }],
      ["balanceDue", { ...t, balanceDue: 16200 }],
    ];
    for (const [path, totals] of cases) {
      expect(issues({ ...d, totals }), path).toEqual([
        expect.stringMatching(new RegExp(`^totals.${path.replace(".", "\\.")}: `)),
      ]);
    }
    expect(issues({ ...d, totals: { ...t, paid: 0, balanceDue: 16200 } })).toEqual([]);
    const { totals: _, ...without } = d;
    expect(issues(without)).toEqual([expect.stringMatching(/^totals/)]);
  });
});

describe("parseIssuedRecord", () => {
  it("returns a frozen record from what storage or an import hands back", () => {
    const result = parseIssuedRecord(JSON.parse(JSON.stringify(data())));
    if (!result.ok) throw new Error(result.error);
    expect(result.record).toEqual(data());
    expect(Object.isFrozen(result.record.document.lines[0])).toBe(true);
  });

  it("says what is wrong instead of throwing", () => {
    const result = parseIssuedRecord({ ...data(), pdf: "nope" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/^pdf: /);
  });
});
