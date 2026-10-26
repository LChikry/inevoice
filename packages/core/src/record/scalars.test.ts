import { describe, expect, it } from "vitest";
import {
  AmountSchema,
  IdSchema,
  IsoDateSchema,
  IsoDateTimeSchema,
  MAX_AMOUNT,
  NonBlankSchema,
  UnsignedAmountSchema,
} from "./scalars";

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

describe("IdSchema", () => {
  it("accepts UUIDs and short tokens", () => {
    expect(ok(IdSchema, crypto.randomUUID())).toBe(true);
    expect(ok(IdSchema, "line_1")).toBe(true);
  });

  it("refuses the keys that reach an object's prototype", () => {
    // An id is a key (custom cells by column id) and a patch path segment: one
    // of these would be dropped by a parser or refused by the operation log.
    for (const id of ["__proto__", "constructor", "prototype"]) {
      expect(ok(IdSchema, id), id).toBe(false);
    }
  });

  it("rejects empty ids and characters that would need escaping in a key or path", () => {
    for (const id of ["", "a b", "a/b", "a.b", "é", "x".repeat(65)]) {
      expect(ok(IdSchema, id), id).toBe(false);
    }
  });
});

describe("NonBlankSchema", () => {
  it("needs a visible character", () => {
    expect(ok(NonBlankSchema, "Acme")).toBe(true);
    expect(ok(NonBlankSchema, "")).toBe(false);
    expect(ok(NonBlankSchema, "   ")).toBe(false);
  });

  it("counts invisible characters as blank", () => {
    // Zero-width space, BOM, word joiner, zero-width joiner, no-break space,
    // ideographic space: a name made of these prints as nothing.
    for (const s of ["\u200B", "\uFEFF", "\u2060", "\u200D", "\u00A0", "\u3000", " \u200B\t"]) {
      expect(ok(NonBlankSchema, s), JSON.stringify(s)).toBe(false);
    }
    expect(ok(NonBlankSchema, "Zoë\u200D")).toBe(true);
  });

  it("counts the blank Braille pattern and marks with nothing to mark as blank", () => {
    // U+2800 prints as nothing; combining accents alone attach to nothing.
    for (const s of ["\u2800", "\u0301", "\u0301\u0308", " \u20DD "]) {
      expect(ok(NonBlankSchema, s), JSON.stringify(s)).toBe(false);
    }
    // A decomposed accented letter keeps its letter.
    expect(ok(NonBlankSchema, "e\u0301")).toBe(true);
    expect(ok(NonBlankSchema, "\u0915\u094D\u0937")).toBe(true); // क्ष
  });
});

describe("dates", () => {
  it("accepts only real calendar dates", () => {
    expect(ok(IsoDateSchema, "2028-02-29")).toBe(true);
    for (const d of ["2026-02-29", "2026-13-01", "17/04/2026", "2026-4-1"]) {
      expect(ok(IsoDateSchema, d), d).toBe(false);
    }
  });

  it("takes timestamps as UTC ISO date-times", () => {
    expect(ok(IsoDateTimeSchema, "2026-10-25T09:30:00.000Z")).toBe(true);
    expect(ok(IsoDateTimeSchema, "yesterday")).toBe(false);
  });
});

describe("amounts", () => {
  it("are integer minor units within ±10^15", () => {
    expect(MAX_AMOUNT).toBe(1_000_000_000_000_000);
    expect(ok(AmountSchema, MAX_AMOUNT)).toBe(true);
    expect(ok(AmountSchema, -MAX_AMOUNT)).toBe(true);
    expect(ok(AmountSchema, MAX_AMOUNT + 1)).toBe(false);
    expect(ok(AmountSchema, 12.5)).toBe(false);
    expect(ok(AmountSchema, Number.NaN)).toBe(false);
  });

  it("are never negative where a negative would mean something else", () => {
    expect(ok(UnsignedAmountSchema, 0)).toBe(true);
    expect(ok(UnsignedAmountSchema, -1)).toBe(false);
  });
});
