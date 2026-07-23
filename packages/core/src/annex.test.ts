import { describe, expect, it } from "vitest";
import { annexLetter, citedLetters, relabelAttachments } from "./annex";
import type { Attachment } from "./types";

function att(id: string, letter = "?"): Attachment {
  return { id, letter, title: id, fileName: `${id}.pdf`, data: new Blob() };
}

describe("annexLetter", () => {
  it("counts A..Z then AA..", () => {
    expect(annexLetter(0)).toBe("A");
    expect(annexLetter(25)).toBe("Z");
    expect(annexLetter(26)).toBe("AA");
    expect(annexLetter(27)).toBe("AB");
  });
});

describe("relabelAttachments", () => {
  it("reassigns letters to match order", () => {
    const out = relabelAttachments([att("x", "C"), att("y", "A"), att("z", "B")]);
    expect(out.map((a) => a.letter)).toEqual(["A", "B", "C"]);
  });
  it("keeps identity of already-correct entries", () => {
    const a = att("x", "A");
    const out = relabelAttachments([a, att("y", "Z")]);
    expect(out[0]).toBe(a);
    expect(out[1]!.letter).toBe("B");
  });
});

describe("citedLetters", () => {
  const list = [att("x", "A"), att("y", "B"), att("z", "C")];
  it("returns letters in attachment order, not ref order", () => {
    expect(citedLetters(["z", "x"], list)).toEqual(["A", "C"]);
  });
  it("drops refs to deleted attachments", () => {
    expect(citedLetters(["y", "gone"], list)).toEqual(["B"]);
  });
});
