import { describe, expect, it } from "vitest";
import {
  AddressSchema,
  BankAccountSchema,
  ContactSchema,
  DraftAddressSchema,
  PartySnapshotSchema,
  TaxIdListSchema,
  TaxIdSchema,
} from "./party";

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

describe("addresses (EN 16931 BG-5 / BG-8)", () => {
  const paris = { lines: ["12 rue de la Paix"], city: "Paris", postalCode: "75002", country: "FR" };

  // Changed in M3 (D5): a saved address needed its country. Every v2 address
  // is free text with no country, and inventing one is not a conversion, so
  // the country is checked where a jurisdiction needs it — at issue (M2).
  it("a saved address has no blank parts, and may have no country yet", () => {
    expect(ok(AddressSchema, paris)).toBe(true);
    expect(ok(AddressSchema, { lines: [], country: "MA" })).toBe(true);
    const { country: _, ...noCountry } = paris;
    expect(ok(AddressSchema, noCountry)).toBe(true);
    expect(ok(AddressSchema, { lines: ["Rabat, Morocco"] })).toBe(true);
    expect(ok(AddressSchema, { ...paris, country: "UK" })).toBe(false);
    expect(ok(AddressSchema, { ...paris, lines: [""] })).toBe(false);
    expect(ok(AddressSchema, { ...paris, city: " " })).toBe(false);
  });

  // Changed in M3 (D5): at most three lines, as EN 16931 has. A v2 address is
  // a textarea of any length; an export folds the lines past its format's
  // limit (C2), the way issuing checks what else a format needs.
  it("has as many lines as were typed, saved or on a draft", () => {
    const five = ["a", "b", "c", "d", "e"];
    expect(ok(AddressSchema, { ...paris, lines: five })).toBe(true);
    expect(ok(DraftAddressSchema, { lines: [...five, ""] })).toBe(true);
  });

  it("on a draft may be half typed, but never names an unknown country", () => {
    expect(ok(DraftAddressSchema, { lines: [""] })).toBe(true);
    expect(ok(DraftAddressSchema, { lines: [], city: "" })).toBe(true);
    expect(ok(DraftAddressSchema, { lines: [], country: "UK" })).toBe(false);
    expect(ok(DraftAddressSchema, { lines: [], street: "x" })).toBe(false);
  });
});

describe("tax identifiers", () => {
  it("are { scheme, value } over the closed scheme list", () => {
    expect(ok(TaxIdSchema, { scheme: "vat", value: "FR40303265045" })).toBe(true);
    expect(ok(TaxIdSchema, { scheme: "ma-ice", value: "001525487000088" })).toBe(true);
    expect(ok(TaxIdSchema, { scheme: "vat", value: "" })).toBe(false);
    expect(ok(TaxIdSchema, { scheme: "cnpj", value: "12" })).toBe(false);
  });

  it("let an identifier with no scheme of its own carry a label", () => {
    const cnpj = "12.345.678/0001-90";
    expect(ok(TaxIdSchema, { scheme: "other", label: "CNPJ", value: cnpj })).toBe(true);
    expect(ok(TaxIdSchema, { scheme: "other", value: cnpj })).toBe(false);
    expect(ok(TaxIdSchema, { scheme: "vat", label: "TVA", value: "FR40303265045" })).toBe(false);
  });

  it("are not listed twice on one party", () => {
    const vat = { scheme: "vat", value: "FR40303265045" };
    expect(ok(TaxIdListSchema, [vat, { scheme: "fr-siren", value: "303265045" }])).toBe(true);
    expect(ok(TaxIdListSchema, [vat, { ...vat }])).toBe(false);
  });

  it("tell two 'other' identifiers apart by their label", () => {
    const capital = { scheme: "other", label: "Capital", value: "1" };
    expect(ok(TaxIdListSchema, [capital, { ...capital, label: "RCS" }])).toBe(true);
    expect(ok(TaxIdListSchema, [capital, { ...capital }])).toBe(false);
  });
});

describe("contacts", () => {
  // Changed in M3 (D5): the email had to be a real address. v2's forms save
  // whatever was typed in the field, and a conversion must not drop it; the
  // address is checked where mail is sent from it, not where it is stored.
  it("need at least one way to reach someone, with no blank parts", () => {
    expect(ok(ContactSchema, { email: "compta@exämple.fr" })).toBe(true);
    expect(ok(ContactSchema, { name: "Accounts", phone: "+212 5 22 00 00 00" })).toBe(true);
    expect(ok(ContactSchema, { email: "billing at kestrel" })).toBe(true);
    expect(ok(ContactSchema, {})).toBe(false);
    expect(ok(ContactSchema, { email: " " })).toBe(false);
  });
});

describe("bank accounts (EN 16931 BG-17)", () => {
  const account = { id: "acc1", holder: "Sam Rivera", iban: "GB82WEST12345698765432" };

  it("hold an IBAN only when its check digits are right", () => {
    expect(ok(BankAccountSchema, account)).toBe(true);
    expect(ok(BankAccountSchema, { ...account, iban: "DE89370400440532013000" })).toBe(true);
    expect(ok(BankAccountSchema, { ...account, iban: "GB82WEST12345698765433" })).toBe(false);
  });

  it("store the IBAN and BIC in their compact upper-case form", () => {
    expect(ok(BankAccountSchema, { ...account, iban: "GB82 WEST 1234 5698 7654 32" })).toBe(false);
    expect(ok(BankAccountSchema, { ...account, iban: "gb82west12345698765432" })).toBe(false);
    expect(ok(BankAccountSchema, { ...account, bic: "DEUTDEFF" })).toBe(true);
    expect(ok(BankAccountSchema, { ...account, bic: "DEUTDEFF500" })).toBe(true);
    expect(ok(BankAccountSchema, { ...account, bic: "deutdeff" })).toBe(false);
  });

  it("hold a Moroccan RIB as its 24 digits", () => {
    const { iban: _, ...noIban } = account;
    expect(ok(BankAccountSchema, { ...noIban, rib: "011519000001205000534921" })).toBe(true);
    expect(ok(BankAccountSchema, { ...noIban, rib: "0115 1900 0001" })).toBe(false);
  });

  it("need an account identifier to pay into (BT-84) and a holder (BT-85)", () => {
    const { iban: _, ...noIban } = account;
    expect(ok(BankAccountSchema, noIban)).toBe(false);
    const us = { ...noIban, accountNumber: "000123456789", routingCode: "021000021" };
    expect(ok(BankAccountSchema, us)).toBe(true);
    expect(ok(BankAccountSchema, { ...account, holder: "" })).toBe(false);
  });
});

describe("party snapshots on a document", () => {
  it("may be incomplete while the document is a draft", () => {
    // What the page holds the moment someone starts typing a buyer by hand.
    expect(ok(PartySnapshotSchema, { name: "", address: { lines: [] }, taxIds: [] })).toBe(true);
    expect(
      ok(PartySnapshotSchema, {
        name: "Acme",
        address: { lines: ["1 Main St"] },
        taxIds: [{ scheme: "vat", value: "" }],
        contact: { email: "" },
      }),
    ).toBe(true);
  });

  it("still refuse what no editor produces", () => {
    const acme = { name: "Acme", address: { lines: [] }, taxIds: [] };
    expect(ok(PartySnapshotSchema, { name: "Acme", taxIds: [] })).toBe(false);
    const gst = { scheme: "gst", value: "" };
    expect(ok(PartySnapshotSchema, { ...acme, taxIds: [gst] })).toBe(false);
    expect(ok(PartySnapshotSchema, { ...acme, acronym: "AC" })).toBe(false);
  });
});
