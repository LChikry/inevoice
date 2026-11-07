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
});
