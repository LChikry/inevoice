import { describe, expect, it } from "vitest";
import { BusinessSchema, sellerSnapshot, type Business } from "./business";
import { PartySnapshotSchema } from "./party";

const NOW = "2026-10-25T09:00:00.000Z";
const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };

function business(overrides: Partial<Business> = {}): Business {
  return {
    id: "biz1",
    legalName: "Atelier Nord SARL",
    displayName: "Atelier Nord",
    address: { lines: ["12 rue de la Paix"], city: "Paris", postalCode: "75002", country: "FR" },
    taxIds: [
      { scheme: "vat", value: "FR40303265045" },
      { scheme: "fr-siren", value: "303265045" },
    ],
    contact: { email: "hello@ateliernord.example" },
    bankAccounts: [
      { id: "acc1", holder: "Atelier Nord SARL", iban: "FR1420041010050500013M02606" },
    ],
    defaults: {
      currency: "EUR",
      language: "fr",
      terms: { kind: "preset", preset: "net30" },
      designId: "classic",
      paperSize: "a4",
      bankAccountId: "acc1",
    },
    fiscalYearStart: { month: 1, day: 1 },
    numbering: {
      code: "ACME",
      series: [
        { id: "s-inv", kind: "invoice", template: "{CODE}-{YY}{SERIES}-{SEQ:4}" },
        { id: "s-inv-b", kind: "invoice", letter: "B", template: "{CODE}-{YY}{SERIES}-{SEQ:4}" },
        { id: "s-cn", kind: "creditNote", letter: "CN", template: "{CODE}-{YY}{SERIES}-{SEQ:4}" },
      ],
    },
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}

const issues = (raw: unknown) => {
  const r = BusinessSchema.safeParse(raw);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("BusinessSchema", () => {
  it("accepts a complete business", () => {
    expect(issues(business())).toEqual([]);
  });

  // Changed in M3 (D5): a legal name and a country were required. v2's
  // profile may have neither — its address is free text, its name optional —
  // and converting it must neither invent them nor drop the business. What
  // issuing needs (both, under EN 16931) is checked at issue (M2), as for a
  // document's seller.
  it("may lack its legal name and its country until it issues", () => {
    expect(issues(business({ legalName: "" }))).toEqual([]);
    expect(issues({ ...business(), address: { lines: ["Rabat, Morocco"] } })).toEqual([]);
    expect(issues({ ...business(), address: { lines: [], country: "UK" } })).toEqual([
      expect.stringMatching(/^address.country/),
    ]);
  });

  // New in M3 (D5): v2's profile holds its bank details as typed, IBAN with
  // spaces included. Saved accounts are held at draft strength, as a
  // document's payment account is; issuing applies BankAccountSchema (M2).
  it("holds its bank accounts as they were typed", () => {
    const typed = {
      id: "acc1",
      holder: "",
      iban: "MA64 0111 0000 0000 0000 0000 123",
      bic: "bcpomamc",
    };
    const defaults = { ...business().defaults, bankAccountId: "acc1" };
    expect(issues(business({ bankAccounts: [typed], defaults }))).toEqual([]);
    const unknownKey = { ...typed, sortCode: "1" } as never;
    expect(issues(business({ bankAccounts: [unknownKey] }))).not.toEqual([]);
  });

  // New in M3 (D5): v2 has no numbering code; a converted business has none
  // until the user sets one, which issuing asks for (M2).
  it("may have no numbering code yet, but never a malformed one", () => {
    expect(issues(business({ numbering: { series: [] } }))).toEqual([]);
    expect(issues(business({ numbering: { code: "", series: [] } }))).not.toEqual([]);
  });

  // New in M3 (D4): v2's profile holds the thank-you line and the footer text
  // new invoices start with; a business's defaults hold them now.
  it("starts new documents with its thank-you line and footer text", () => {
    const footerText = "SARL au capital de 10 000 MAD";
    const defaults = { ...business().defaults, thankYou: "", footerText };
    expect(issues(business({ defaults }))).toEqual([]);
  });

  it("starts its fiscal year on a day every year has", () => {
    for (const ok of [{ month: 4, day: 1 }, { month: 2, day: 28 }, { month: 12, day: 31 }]) {
      expect(issues(business({ fiscalYearStart: ok })), JSON.stringify(ok)).toEqual([]);
    }
    // 29 February is not a day every year has, so a year starting on it is undefined.
    for (const bad of [
      { month: 2, day: 29 },
      { month: 4, day: 31 },
      { month: 13, day: 1 },
      { month: 0, day: 1 },
      { month: 1, day: 0 },
      { month: 1.5, day: 1 },
    ]) {
      expect(issues(business({ fiscalYearStart: bad })), JSON.stringify(bad)).not.toEqual([]);
    }
  });

  it("prints only an account it has", () => {
    const b = business();
    expect(issues({ ...b, defaults: { ...b.defaults, bankAccountId: "acc9" } })).toEqual([
      expect.stringMatching(/^defaults.bankAccountId: .*acc9/),
    ]);
  });

  it("keeps series apart: unique ids, one series per kind and letter", () => {
    const b = business();
    const [first] = b.numbering.series;
    const withSeries = (series: unknown[]) => ({ ...b, numbering: { ...b.numbering, series } });
    expect(issues(withSeries([first, { ...first!, id: "s-2" }]))).toEqual([
      expect.stringMatching(/^numbering.series.1: .*invoice/),
    ]);
    expect(issues(withSeries([first, { ...first!, letter: "C" }]))).toEqual([
      expect.stringMatching(/^numbering.series.1: .*s-inv/),
    ]);
  });

  it("uses only characters an invoice number may contain", () => {
    const b = business();
    for (const code of ["acme", "AC ME", "", "ACME-"]) {
      expect(issues({ ...b, numbering: { ...b.numbering, code } }), code).not.toEqual([]);
    }
    const lowerLetter = { id: "s", kind: "invoice", letter: "b", template: "x" };
    expect(issues({ ...b, numbering: { ...b.numbering, series: [lowerLetter] } })).not.toEqual([]);
  });

  it("carries the clock stamp of its last change, and no second updatedAt (R10)", () => {
    const { lastChange: _, ...unstamped } = business();
    expect(issues(business())).toEqual([]);
    expect(issues(unstamped)).toEqual([expect.stringMatching(/^lastChange/)]);
    expect(issues({ ...business(), updatedAt: NOW })).not.toEqual([]);
  });

  it("keeps a deleted business as a tombstone (R10)", () => {
    expect(issues(business({ deletedAt: NOW }))).toEqual([]);
    expect(issues(business({ deletedAt: "yesterday" }))).not.toEqual([]);
  });

  it("refuses keys it does not know", () => {
    expect(issues({ ...business(), acronym: "AN" })).not.toEqual([]);
  });
});

/** The seller snapshot of `b`, which the test expects to succeed. */
function seller(b: Business) {
  const r = sellerSnapshot(b);
  if (!r.ok) throw new Error(r.error);
  return r.snapshot;
}

describe("sellerSnapshot", () => {
  it("says why, instead of giving an empty seller, for a business the schema refuses (S2)", () => {
    // A default bank account that was deleted: one stray rule, and the
    // snapshot used to come back empty without a word.
    const b = business();
    const dangling = sellerSnapshot({ ...b, defaults: { ...b.defaults, bankAccountId: "gone" } });
    expect(dangling).toEqual({
      ok: false,
      error: expect.stringMatching(/^defaults.bankAccountId: /),
    });
    // Changed in M3 (D5): this case was a blank legal name, which a business
    // may now have (decision 20 — v2's profile may have none). Any field the
    // schema still refuses shows the same: the reason, not an empty seller.
    expect(sellerSnapshot({ ...b, createdAt: "yesterday" })).toEqual({
      ok: false,
      error: expect.stringMatching(/^createdAt: /),
    });
    expect(sellerSnapshot(null as never).ok).toBe(false);
  });

  it("copies the business onto a document, detached from it", () => {
    const b = business();
    const snapshot = seller(b);
    expect(snapshot).toEqual({
      name: "Atelier Nord SARL",
      displayName: "Atelier Nord",
      address: { lines: ["12 rue de la Paix"], city: "Paris", postalCode: "75002", country: "FR" },
      taxIds: [
        { scheme: "vat", value: "FR40303265045" },
        { scheme: "fr-siren", value: "303265045" },
      ],
      contact: { email: "hello@ateliernord.example" },
    });
    expect(PartySnapshotSchema.safeParse(snapshot).success).toBe(true);
    b.address.lines[0] = "1 avenue Foch";
    b.taxIds.pop();
    expect(snapshot.address.lines[0]).toBe("12 rue de la Paix");
    expect(snapshot.taxIds).toHaveLength(2);
  });
});
