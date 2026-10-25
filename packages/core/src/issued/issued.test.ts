import { describe, expect, it } from "vitest";
import type { IssuedDocument } from "../record/document";
import {
  freezeIssuedRecord,
  IssuedRecordSchema,
  parseIssuedRecord,
  type IssuedRecordData,
} from "./issued";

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
    payments: [],
    annexes: [],
    designId: "classic",
    paperSize: "a4",
    createdAt: NOW,
    lastChange: STAMP,
  };
}

function data(): IssuedRecordData {
  return {
    document: issuedDocument(),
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

describe("freezeIssuedRecord", () => {
  it("freezes the record all the way down", () => {
    const record = freezeIssuedRecord(data());
    const reachable = [
      record,
      record.document,
      record.document.lines,
      record.document.lines[0],
      record.document.lines[0]!.tax,
      record.document.seller.address.lines,
      record.design,
      record.design.design,
      record.fonts,
    ];
    for (const value of reachable) expect(Object.isFrozen(value)).toBe(true);
  });

  it("refuses a write at runtime, not only in the type", () => {
    const record = freezeIssuedRecord(data());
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
    const record = freezeIssuedRecord(input);
    input.document.lines[0]!.title = "Changed afterwards";
    expect(record.document.lines[0]!.title).toBe("Site survey");
    expect(Object.isFrozen(input.document)).toBe(false);
  });

  it("is readonly in the type, all the way down", () => {
    const record = freezeIssuedRecord(data());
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
