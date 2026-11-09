import { describe, expect, it } from "vitest";
import { ls001 } from "@inevoice/document";
import { computeTotals } from "@inevoice/core";
import { readUnit, sheetColumns } from "./columns";

describe("the sheet's columns", () => {
  it("read a unit by its code or its label in either language", () => {
    expect(readUnit("HUR", "en")).toBe("HUR");
    expect(readUnit("h", "en")).toBe("HUR");
    expect(readUnit("jour", "en")).toBe("DAY");
    expect(readUnit("", "en")).toBe("C62");
    expect(readUnit("parsec", "en")).toBeUndefined();
  });

  it("read typed and pasted text as the page does, and refuse what is no value", () => {
    const doc = ls001();
    const cols = Object.fromEntries(sheetColumns(doc, computeTotals(doc, [])).map((c) => [c.id, c]));
    expect(cols["quantity"]!.edit!.read("2.5")).toBe("2.5");
    expect(cols["quantity"]!.edit!.read("abc")).toBeUndefined();
    expect(cols["unitPrice"]!.edit!.read("1,234.50")).toBe(123450);
    expect(cols["tax"]!.edit!.read("10%")).toBe("10");
    expect(cols["description"]!.edit!.read("  ")).toBeNull(); // emptied: the key is removed
    expect(cols["amount"]!.edit).toBeUndefined(); // computed
    expect(cols["title"]!.show(doc.lines[0]!, 0)).toBe("Instrumentation run 01");
  });

  it("show a computed column read-only, its error in the cell, and a driven field read-only", () => {
    const base = ls001();
    const doc = {
      ...base,
      columns: [
        { id: "h", name: "Hours", type: "number" as const },
        { id: "fee", name: "Fee", type: "money" as const, formula: "[Hours] * 10", drives: "unitPrice" as const },
        { id: "bad", name: "Bad", type: "number" as const, formula: "[Rate]" },
      ],
      lines: base.lines.map((l, i) => (i === 0 ? { ...l, custom: { h: "2" } } : l)),
    };
    const cols = Object.fromEntries(sheetColumns(doc, computeTotals(doc, [])).map((c) => [c.id, c]));
    expect(cols["custom:fee"]!.edit).toBeUndefined();
    expect(cols["custom:fee"]!.show(doc.lines[0]!, 0)).toBe("20.00");
    expect(cols["custom:bad"]!.show(doc.lines[0]!, 0)).toBe("#REF!");
    expect(cols["custom:bad"]!.error!(doc.lines[0]!)).toMatch(/^#REF! .*rate/);
    // The price is set where Fee has a value (line 1), and typed where it is blank.
    expect(cols["unitPrice"]!.locked!(doc.lines[0]!)).toBe("Set by the column “Fee”");
    expect(cols["unitPrice"]!.locked!(doc.lines[1]!)).toBeUndefined();
    expect(cols["custom:fee"]!.show(doc.lines[1]!, 1)).toBe("");
    expect(cols["custom:h"]!.edit).toBeDefined();
  });
});
