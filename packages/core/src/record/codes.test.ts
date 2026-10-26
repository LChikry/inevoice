import { describe, expect, expectTypeOf, it } from "vitest";
import { CURRENCIES } from "../currencies";
import { COUNTRY_CODES, CountryCodeSchema } from "./country";
import {
  CURRENCY_CODES,
  CurrencyCodeSchema,
  currencyExponent,
  type CurrencyCode,
} from "./currency";
import { schemesWithRole, vatRateProblem, VatCategorySchema } from "./tax";
import { UnitCodeSchema } from "./units";

describe("currencies", () => {
  it("accept exactly the codes the v2 model accepts, so no v2 export is refused", () => {
    expect([...CURRENCY_CODES].sort()).toEqual(CURRENCIES.map((c) => c.code).sort());
  });

  it("use ISO 4217's decimal exponents — the same as v2's except where v2 counts fifths", () => {
    const differ = CURRENCIES.map((c) => [
      c.code,
      c.base,
      c.exponent,
      currencyExponent(c.code as CurrencyCode),
    ]).filter(([, , v2, v3]) => v2 !== v3);
    // dinero.js models the ariary and the ouguiya as base 5, exponent 1.
    expect(differ).toEqual([
      ["MGA", 5, 1, 2],
      ["MRU", 5, 1, 2],
    ]);
    expect([currencyExponent("JPY"), currencyExponent("USD"), currencyExponent("BHD")]).toEqual([
      0, 2, 3,
    ]);
  });

  it("give no exponent at all for a code that is not one, so a formatter must decide", () => {
    // Not NaN: pow10 read it as 0, Intl.NumberFormat throws on it, toFixed and
    // padStart treat it as 0 — a NaN exponent misbehaves silently or throws
    // on the render path. `undefined` makes the compiler stop the first
    // formatter that forgets.
    for (const code of ["XYZ", "constructor", Object.create(null), 5]) {
      expect(currencyExponent(code as CurrencyCode)).toBeUndefined();
    }
    expectTypeOf(currencyExponent).returns.toEqualTypeOf<number | undefined>();
  });

  it("refuse codes that have no exponent", () => {
    for (const code of ["XYZ", "usd", "XAU", "XTS", "XXX", ""]) {
      expect(CurrencyCodeSchema.safeParse(code).success, code).toBe(false);
    }
  });
});

describe("countries", () => {
  it("are ISO 3166-1 alpha-2 plus Kosovo", () => {
    expect(COUNTRY_CODES).toHaveLength(250);
    for (const code of ["MA", "FR", "US", "GB", "XK"]) {
      expect(CountryCodeSchema.safeParse(code).success, code).toBe(true);
    }
    for (const code of ["UK", "EU", "1A", "XI", "ma", "FRA"]) {
      expect(CountryCodeSchema.safeParse(code).success, code).toBe(false);
    }
  });
});

describe("units", () => {
  it("are real Rec 20 codes, not look-alikes", () => {
    for (const code of ["HUR", "DAY", "C62", "H87", "D68", "KGM"]) {
      expect(UnitCodeSchema.safeParse(code).success, code).toBe(true);
    }
    // HRS and PCE are not Rec 20 codes; e-invoice validators reject them.
    for (const code of ["HRS", "PCE", "hour", "hur", ""]) {
      expect(UnitCodeSchema.safeParse(code).success, code).toBe(false);
    }
  });
});

describe("VAT categories", () => {
  it("are EN 16931's subset of UNCL5305", () => {
    for (const code of ["S", "Z", "E", "AE", "K", "G", "O", "L", "M", "B"]) {
      expect(VatCategorySchema.safeParse(code).success, code).toBe(true);
    }
    expect(VatCategorySchema.safeParse("VAT").success).toBe(false);
  });

  it("tie the rate to the category as EN 16931 does", () => {
    expect(vatRateProblem("S", "20")).toBeUndefined();
    expect(vatRateProblem("S", "0")).toMatch(/above 0/);
    expect(vatRateProblem("AE", "0")).toBeUndefined();
    expect(vatRateProblem("AE", "20")).toMatch(/rate of 0/);
    expect(vatRateProblem("O", "0")).toBeUndefined();
    expect(vatRateProblem("L", "7")).toBeUndefined();
    expect(vatRateProblem("L", "0")).toBeUndefined();
  });
});

describe("tax identifier schemes", () => {
  it("say which EN 16931 term each one fills", () => {
    expect(schemesWithRole("vat")).toEqual(["vat"]);
    expect(schemesWithRole("legalRegistration")).toEqual([
      "fr-siren",
      "fr-siret",
      "ma-ice",
      "gb-crn",
    ]);
  });
});
