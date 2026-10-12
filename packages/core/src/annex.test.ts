import { describe, expect, it } from "vitest";
import { annexLabel, annexLetter, citedLetters } from "./annex";

describe("annexLetter", () => {
  it("counts A..Z then AA..", () => {
    expect(annexLetter(0)).toBe("A");
    expect(annexLetter(25)).toBe("Z");
    expect(annexLetter(26)).toBe("AA");
    expect(annexLetter(27)).toBe("AB");
  });
});

describe("citedLetters", () => {
  const list = [{ id: "x" }, { id: "y" }, { id: "z" }];

  it("returns letters in annex order, not citation order", () => {
    expect(citedLetters(["z", "x"], list)).toEqual(["A", "C"]);
  });

  it("drops refs to annexes that are no longer on the invoice", () => {
    expect(citedLetters(["y", "gone"], list)).toEqual(["B"]);
  });

  it("follows the list — the same citation reads differently after a reorder", () => {
    expect(citedLetters(["z"], list)).toEqual(["C"]);
    expect(citedLetters(["z"], [{ id: "z" }, { id: "x" }, { id: "y" }])).toEqual(["A"]);
  });
});

describe("annexLabel", () => {
  const annex = { title: "Site survey", fileName: "survey.pdf" };

  it("letters by position", () => {
    expect(annexLabel("en", 0, annex)).toBe("Annex A — Site survey");
    expect(annexLabel("en", 2, annex)).toBe("Annex C — Site survey");
  });

  it("speaks the invoice's language", () => {
    expect(annexLabel("fr", 1, annex)).toBe("Pièce jointe B — Site survey");
  });

  it("falls back to the file name for an untitled annex", () => {
    expect(annexLabel("en", 0, { title: "", fileName: "scan.pdf" })).toBe("Annex A — scan.pdf");
  });
});
