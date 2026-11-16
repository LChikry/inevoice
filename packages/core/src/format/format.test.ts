import { describe, expect, it } from "vitest";
import { UNIT_CODES } from "../record/units";
import {
  UNIT_LABELS,
  countryName,
  unitLabel,
  annexLetter,
  formatAmount,
  formatDate,
  formatDecimal,
  formatMoney,
  parseAmount,
  parseDecimal,
} from "./format";

describe("money", () => {
  it("formats minor units exactly, with the currency's digits", () => {
    expect(formatAmount(123456, "EUR")).toBe("1,234.56");
    expect(formatAmount(-5, "EUR")).toBe("\u22120.05");
    expect(formatAmount(1234, "JPY")).toBe("1,234");
    expect(formatAmount(1234, "BHD")).toBe("1.234");
    expect(formatAmount(10 ** 15, "USD")).toBe("10,000,000,000,000.00");
    expect(formatMoney(123456, "EUR")).toBe("€1,234.56");
    expect(formatMoney(-500, "USD")).toBe("\u2212$5.00");
    expect(formatMoney(100, "MAD")).toBe("MAD 1.00");
  });

  it("prints something for what is not an amount or a currency", () => {
    expect(formatAmount(Number.NaN, "EUR")).toBe("0.00");
    expect(formatAmount(150, "XXQ" as never)).toBe("1.50");
  });

  it("parses what a user types, and nothing half typed", () => {
    expect(parseAmount("1,234.56", "EUR")).toBe(123456);
    expect(parseAmount("1234.5", "EUR")).toBe(123450);
    expect(parseAmount("12,5", "EUR")).toBe(1250);
    expect(parseAmount("1,234", "EUR")).toBe(123400);
    expect(parseAmount("€ 45", "EUR")).toBe(4500);
    expect(parseAmount("-3", "EUR")).toBe(-300);
    expect(parseAmount("\u22123.50", "EUR")).toBe(-350);
    expect(parseAmount("12.", "EUR")).toBeUndefined();
    expect(parseAmount("-", "EUR")).toBeUndefined();
    expect(parseAmount("1.234", "EUR")).toBeUndefined();
    expect(parseAmount("1.234", "BHD")).toBe(1234);
    expect(parseAmount("abc", "EUR")).toBeUndefined();
  });
});

describe("decimals", () => {
  it("formats and parses quantities in canonical form", () => {
    expect(formatDecimal("1500.25")).toBe("1,500.25");
    expect(parseDecimal("1.50")).toBe("1.5");
    expect(parseDecimal("007")).toBe("7");
    expect(parseDecimal("2,5")).toBe("2.5");
    expect(parseDecimal("-2")).toBeUndefined();
    expect(parseDecimal("-2", { signed: true })).toBe("-2");
    expect(parseDecimal("1.")).toBeUndefined();
    expect(parseDecimal("0.1234567")).toBeUndefined();
  });
});

describe("dates and letters", () => {
  it("spells the month in the document's language", () => {
    expect(formatDate("2026-04-17", "en")).toBe("17 April 2026");
    expect(formatDate("2026-04-17", "fr")).toBe("17 avril 2026");
    expect(formatDate("2026-09-07", "en", { short: true })).toBe("7 Sep 2026");
    expect(formatDate("2026-05-07", "en", { short: true })).toBe("7 May 2026");
    expect(formatDate("2026-06-01", "fr", { short: true })).toBe("1 juin 2026");
    expect(formatDate("2026-07-01", "fr", { short: true })).toBe("1 juil. 2026");
    expect(formatDate("2026-02-01", "fr", { short: true })).toBe("1 fév. 2026");
    expect(formatDate("nope", "en")).toBe("nope");
  });

  it("letters annexes by position", () => {
    expect([0, 1, 25, 26, 27].map(annexLetter)).toEqual(["A", "B", "Z", "AA", "AB"]);
  });
});

describe("units and countries", () => {
  it("labels every curated unit in both languages", () => {
    expect(Object.keys(UNIT_LABELS).sort()).toEqual([...UNIT_CODES].sort());
    expect(unitLabel("HUR", "fr")).toBe("h");
    expect(unitLabel("DAY", "fr")).toBe("jour");
    expect(unitLabel("C62", "en")).toBe("");
  });

  it("names countries in the document's language", () => {
    expect(countryName("DE", "en")).toBe("Germany");
    expect(countryName("DE", "fr")).toBe("Allemagne");
    expect(countryName("nope", "en")).toBe("");
  });
});
