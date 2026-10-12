import { describe, expect, it } from "vitest";
import {
  AcronymTakenError,
  deriveAcronym,
  disambiguateAcronym,
  isAcronym,
  normalizeAcronym,
  suggestNumber,
} from "./numbering";

describe("deriveAcronym", () => {
  it("takes initials of multi-word names", () => {
    expect(deriveAcronym("Kestrel Labs Corp")).toBe("MMC");
    expect(deriveAcronym("International Business Machines")).toBe("IBM");
  });
  it("takes first 3 letters of single-word names", () => {
    expect(deriveAcronym("Google")).toBe("GOO");
    expect(deriveAcronym("X")).toBe("X");
  });
  it("strips diacritics and punctuation", () => {
    expect(deriveAcronym("Électricité de France")).toBe("EDF");
    expect(deriveAcronym("O'Brien & Sons, Ltd.")).toBe("OBSL");
  });
  it("falls back to INV for empty names", () => {
    expect(deriveAcronym("")).toBe("INV");
    expect(deriveAcronym("  —  ")).toBe("INV");
  });
});

describe("disambiguateAcronym", () => {
  it("returns the base when free", () => {
    expect(disambiguateAcronym("MMC", [])).toBe("MMC");
  });
  it("suffixes digits on collision", () => {
    expect(disambiguateAcronym("MMC", ["MMC"])).toBe("MMC2");
    expect(disambiguateAcronym("MMC", ["MMC", "MMC2"])).toBe("MMC3");
  });
});

describe("suggestNumber", () => {
  it("starts a fresh sequence at 001", () => {
    expect(suggestNumber("MMC", [])).toBe("MMC-001");
  });
  it("continues from the max existing number", () => {
    expect(suggestNumber("MMC", ["MMC-001", "MMC-007", "MMC-003"])).toBe("MMC-008");
  });
  it("ignores other acronyms, including suffixed ones", () => {
    expect(suggestNumber("MMC", ["MMC2-004", "ABC-009", undefined])).toBe("MMC-001");
  });
  it("grows past 3 digits without truncation", () => {
    expect(suggestNumber("MMC", ["MMC-999"])).toBe("MMC-1000");
  });
  it("handles acronyms with regex-special characters safely", () => {
    expect(suggestNumber("A.B", ["A.B-002"])).toBe("A.B-003");
  });
});

describe("normalizeAcronym / isAcronym", () => {
  it("trims and upper-cases, so uniqueness cannot be dodged by case or a space", () => {
    expect(normalizeAcronym("  mmc ")).toBe("MMC");
    expect(normalizeAcronym("Ai2")).toBe("AI2");
  });

  it("accepts only what could be stored as it is", () => {
    expect(isAcronym("MMC")).toBe(true);
    expect(isAcronym("AI2")).toBe(true);
    for (const bad of ["", "mmc", " MMC", "MMC "]) expect(isAcronym(bad), bad).toBe(false);
  });

  it("everything the suggestion functions produce is already an acronym", () => {
    for (const name of ["Kestrel Labs Corp", "google", "Łódź Systems", "", "a b c"]) {
      const derived = deriveAcronym(name);
      expect(isAcronym(derived), name).toBe(true);
      expect(isAcronym(disambiguateAcronym(derived, [derived])), name).toBe(true);
    }
  });
});

describe("AcronymTakenError", () => {
  it("names the acronym, in a sentence a form can show as it is", () => {
    const err = new AcronymTakenError("AI");
    expect(err.acronym).toBe("AI");
    expect(err.message).toBe('Acronym "AI" is already used by another client.');
    expect(err).toBeInstanceOf(Error);
  });
});
