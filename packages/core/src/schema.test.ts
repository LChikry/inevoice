import { describe, expect, it } from "vitest";
import { newInvoice } from "./defaults";
import { coerceSlots } from "./schema";
import { invoiceToJSON, parseInvoiceJSON } from "./serialization";
import { SCHEMA_VERSION, type Invoice } from "./types";

async function exported(overrides: Partial<Invoice> = {}): Promise<Record<string, unknown>> {
  const json = await invoiceToJSON({
    invoice: newInvoice(undefined, overrides),
    annexBytes: new Map(),
  });
  return JSON.parse(JSON.stringify(json)) as Record<string, unknown>;
}

function invoiceFromJSON(raw: unknown): Invoice {
  return parseInvoiceJSON(raw).invoice;
}

describe("invoiceFromJSON validation (F5)", () => {
  it("accepts a well-formed export", async () => {
    const raw = await exported({ number: "MM-001" });
    expect(invoiceFromJSON(raw).number).toBe("MM-001");
  });

  it("rejects a payload missing items/slots/currency", () => {
    // The exact shape that used to import clean and then crash the editor.
    expect(() => invoiceFromJSON({ schemaVersion: SCHEMA_VERSION, id: "x", annexes: [] })).toThrow(
      /items/,
    );
  });

  it("rejects an unknown currency before it reaches computeTotals", async () => {
    const raw = await exported();
    raw.currency = "XYZ";
    expect(() => invoiceFromJSON(raw)).toThrow(/currency/i);
  });

  it("rejects a non-numeric quantity", async () => {
    const raw = await exported({
      items: [{ id: "i1", title: "t", qty: 1, unitPrice: 100, taxPct: 0, annexRefs: [] }],
    });
    (raw.items as Array<Record<string, unknown>>)[0]!.qty = "two";
    expect(() => invoiceFromJSON(raw)).toThrow(/qty/);
  });

  it("rejects an out-of-range tax rate", async () => {
    const raw = await exported({
      items: [{ id: "i1", title: "t", qty: 1, unitPrice: 100, taxPct: 0, annexRefs: [] }],
    });
    (raw.items as Array<Record<string, unknown>>)[0]!.taxPct = 400;
    expect(() => invoiceFromJSON(raw)).toThrow(/taxPct/);
  });

  it("rejects a malformed issue date", async () => {
    const raw = await exported();
    raw.issueDate = "17/04/2026";
    expect(() => invoiceFromJSON(raw)).toThrow(/issueDate/);
  });

  it("still rejects unknown schema versions", () => {
    expect(() => invoiceFromJSON({ schemaVersion: 99 })).toThrow(/schemaVersion/);
    expect(() => invoiceFromJSON(null)).toThrow();
  });

  it("keeps a credit line, which is legitimate", async () => {
    const raw = await exported({
      items: [{ id: "i1", title: "credit", qty: 1, unitPrice: -2500, taxPct: 0, annexRefs: [] }],
    });
    expect(invoiceFromJSON(raw).items[0]!.unitPrice).toBe(-2500);
  });
});

describe("slot coercion (F8, decision #12)", () => {
  it("passes known variant ids through untouched", () => {
    const { slots, coerced } = coerceSlots({
      header: "header/B",
      parties: "parties/B",
      items: "items/A",
      totals: "totals/A",
      footer: "footer/A",
    });
    expect(slots.header).toBe("header/B");
    expect(coerced).toEqual([]);
  });

  it("falls back to the slot default and names what it changed", () => {
    const { slots, coerced } = coerceSlots({
      header: "header/Z",
      parties: "parties/A",
      items: "items/from-the-future",
      totals: "totals/A",
      footer: "footer/A",
    });
    expect(slots.header).toBe("header/A");
    expect(slots.items).toBe("items/A");
    expect(coerced).toEqual(["header", "items"]);
  });

  it("never rejects an invoice over a cosmetic variant id", async () => {
    const raw = await exported({ number: "MM-007" });
    (raw.slots as Record<string, string>).header = "header/Q";
    const { invoice, coercedSlots } = parseInvoiceJSON(raw);
    expect(invoice.number).toBe("MM-007");
    expect(invoice.slots.header).toBe("header/A");
    expect(coercedSlots).toEqual(["header"]);
  });
});
