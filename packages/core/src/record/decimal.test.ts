import { describe, expect, it } from "vitest";
import { PercentSchema, pow10, QuantitySchema, SignedDecimalSchema, toScaled } from "./decimal";

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

describe("QuantitySchema", () => {
  it("accepts canonical non-negative decimals", () => {
    for (const q of ["0", "1", "1.5", "0.25", "12.125", "999999999.999999"]) {
      expect(ok(QuantitySchema, q), q).toBe(true);
    }
  });

  it("rejects every second spelling of a number, so equal quantities are equal strings", () => {
    // One spelling per number: "1.50" and "1.5" stored side by side would
    // compare unequal in a patch, a sort or a sync merge.
    for (const q of ["1.50", "01", "1.", ".5", "+1", "1e3", " 1", "1 ", "1,5", "-0", ""]) {
      expect(ok(QuantitySchema, q), q).toBe(false);
    }
  });

  it("rejects numbers, negatives and anything past the bounds", () => {
    expect(ok(QuantitySchema, 1.5)).toBe(false);
    expect(ok(QuantitySchema, "-1")).toBe(false);
    expect(ok(QuantitySchema, "1000000000")).toBe(false); // 10 integer digits
    expect(ok(QuantitySchema, "0.0000001")).toBe(false); // 7 fraction digits
  });
});

describe("PercentSchema", () => {
  it("holds the rates real tax systems use", () => {
    for (const r of ["0", "5.5", "8.1", "20", "8.875", "6.9375", "100"]) {
      expect(ok(PercentSchema, r), r).toBe(true);
    }
  });

  it("stays within 0–100 and four decimals", () => {
    for (const r of ["100.0001", "101", "-1", "0.00001", "20.0"]) {
      expect(ok(PercentSchema, r), r).toBe(false);
    }
  });
});

describe("SignedDecimalSchema", () => {
  it("accepts negatives but not negative zero", () => {
    expect(ok(SignedDecimalSchema, "-2.5")).toBe(true);
    expect(ok(SignedDecimalSchema, "-0")).toBe(false);
    expect(ok(SignedDecimalSchema, "-0.5")).toBe(true);
  });
});

describe("pow10", () => {
  it("never throws, whatever the exponent", () => {
    expect(pow10(0)).toBe(1n);
    expect(pow10(3)).toBe(1000n);
    for (const n of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1e9]) {
      expect(() => pow10(n), String(n)).not.toThrow();
    }
  });
});

describe("toScaled", () => {
  it("reads a decimal as an exact scaled integer", () => {
    expect(toScaled("0")).toEqual({ units: 0n, scale: 0 });
    expect(toScaled("3")).toEqual({ units: 3n, scale: 0 });
    expect(toScaled("1.5")).toEqual({ units: 15n, scale: 1 });
    expect(toScaled("0.1")).toEqual({ units: 1n, scale: 1 });
    expect(toScaled("-2.25")).toEqual({ units: -225n, scale: 2 });
    expect(toScaled("999999999.999999")).toEqual({ units: 999999999999999n, scale: 6 });
  });

  it("reads anything that is not a decimal as zero rather than throwing", () => {
    // It sits on the totals path, which runs on render and must never throw.
    for (const s of ["", "abc", "1e3", "NaN", "1.2.3"]) {
      expect(toScaled(s), s).toEqual({ units: 0n, scale: 0 });
    }
  });
});
