import { describe, expect, it } from "vitest";
import { newInvoice } from "./defaults";
import { ClientSchema, coerceSlots, TemplateSchema } from "./schema";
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

describe("integrity constraints (M19)", () => {
  const ITEM = { id: "i1", title: "t", qty: 1, unitPrice: 100, taxPct: 0, annexRefs: [] };
  const ANNEX = { id: "a1", title: "Survey", fileName: "survey.pdf", dataBase64: "" };

  it("requires an issue date", async () => {
    const raw = await exported();
    delete raw.issueDate;
    expect(() => invoiceFromJSON(raw)).toThrow(/issueDate/);
  });

  it("rejects a date that is shaped right but is not a day", async () => {
    // "2026-13-45" passed the old regex, landed in IndexedDB, and then threw
    // out of dueDateFromTerms the first time a terms preset was picked.
    for (const field of ["issueDate", "dueDate"]) {
      const raw = await exported();
      raw[field] = "2026-13-45";
      expect(() => invoiceFromJSON(raw), field).toThrow(new RegExp(field));
    }
    const leap = await exported();
    leap.issueDate = "2026-02-29";
    expect(() => invoiceFromJSON(leap)).toThrow(/issueDate/);
  });

  it("rejects timestamps that are not ISO date-times", async () => {
    const raw = await exported();
    raw.updatedAt = "yesterday";
    expect(() => invoiceFromJSON(raw)).toThrow(/updatedAt/);
  });

  it("bounds a percentage discount to 0–100 and a fixed one to non-negative money", async () => {
    const parse = async (discount: unknown) => invoiceFromJSON({ ...(await exported()), discount });
    await expect(parse({ kind: "pct", value: 250 })).rejects.toThrow(/discount/);
    await expect(parse({ kind: "pct", value: -1 })).rejects.toThrow(/discount/);
    await expect(parse({ kind: "fixed", value: -500 })).rejects.toThrow(/discount/);
    await expect(parse({ kind: "fixed", value: 12.5 })).rejects.toThrow(/discount/);
    expect((await parse({ kind: "pct", value: 7.5 })).discount).toEqual({ kind: "pct", value: 7.5 });
    expect((await parse({ kind: "fixed", value: 1500 })).discount).toEqual({
      kind: "fixed",
      value: 1500,
    });
  });

  it("rejects a negative quantity or a negative amount paid", async () => {
    const negQty = { ...(await exported()), items: [{ ...ITEM, qty: -1 }] };
    expect(() => invoiceFromJSON(negQty)).toThrow(/qty/);
    const negPaid = { ...(await exported()), paid: -1 };
    expect(() => invoiceFromJSON(negPaid)).toThrow(/paid/);
  });

  it("takes terms as a preset or as text — not neither, not both", async () => {
    const parse = async (terms: unknown) => invoiceFromJSON({ ...(await exported()), terms });
    await expect(parse({})).rejects.toThrow(/terms/);
    await expect(parse({ preset: "net30", text: "and also this" })).rejects.toThrow(/terms/);
    expect((await parse({ preset: "net30" })).terms).toEqual({ preset: "net30" });
    // "Custom, nothing typed yet" — what the editor writes when … is picked.
    expect((await parse({ text: "" })).terms).toEqual({ text: "" });
  });

  it("rejects a citation of an annex the invoice does not have", async () => {
    const raw = { ...(await exported()), items: [{ ...ITEM, annexRefs: ["ghost"] }] };
    expect(() => invoiceFromJSON(raw)).toThrow(
      /items\.0\.annexRefs: Cites an annex this invoice does not have: ghost/,
    );
  });

  it("accepts a citation of an annex it does have", async () => {
    const raw = {
      ...(await exported()),
      items: [{ ...ITEM, annexRefs: ["a1"] }],
      annexes: [ANNEX],
    };
    expect(invoiceFromJSON(raw).items[0]!.annexRefs).toEqual(["a1"]);
  });

  it("rejects two annexes, or two items, sharing an id", async () => {
    const twinAnnexes = { ...(await exported()), annexes: [ANNEX, { ...ANNEX, title: "Twin" }] };
    expect(() => invoiceFromJSON(twinAnnexes)).toThrow(/Duplicate annex id: a1/);
    const twinItems = { ...(await exported()), items: [ITEM, ITEM] };
    expect(() => invoiceFromJSON(twinItems)).toThrow(/Duplicate item id: i1/);
  });
});

describe("client and preset records", () => {
  const client = { id: "c1", name: "Acme", acronym: "ACM", createdAt: "2026-01-01T00:00:00.000Z" };

  it("accepts a normalised acronym and rejects everything else", () => {
    expect(ClientSchema.safeParse(client).success).toBe(true);
    for (const acronym of ["", "acm", " ACM", "ACM "]) {
      expect(ClientSchema.safeParse({ ...client, acronym }).success, JSON.stringify(acronym)).toBe(
        false,
      );
    }
  });

  it("requires a client and a preset to have a name", () => {
    expect(ClientSchema.safeParse({ ...client, name: "" }).success).toBe(false);
    const slots = {
      header: "header/A",
      parties: "parties/A",
      items: "items/A",
      totals: "totals/A",
      footer: "footer/A",
    };
    expect(TemplateSchema.safeParse({ id: "t1", name: "Compact", slots }).success).toBe(true);
    expect(TemplateSchema.safeParse({ id: "t1", name: "", slots }).success).toBe(false);
  });
});

describe("the editor's own output always passes its own schema", () => {
  it("round-trips a new invoice with every optional part switched on", async () => {
    // The standing rule in schema.ts: a constraint the editor could break would
    // reject the user's own export. This is the shape the editor produces.
    const raw = await exported({
      number: "MM-001",
      dueDate: "2026-05-17",
      terms: { text: "" },
      discount: { kind: "fixed", value: 0 },
      paid: 0,
      showTax: true,
      items: [{ ...{ id: "i1", title: "", qty: 0, unitPrice: -2500, taxPct: 100, annexRefs: [] } }],
    });
    expect(invoiceFromJSON(raw).number).toBe("MM-001");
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
