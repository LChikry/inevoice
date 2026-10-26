import { describe, expect, it } from "vitest";
import type { Discount, Line } from "./line";
import type { Payment } from "./payment";
import { computeTotals, lineAmount, showsTax } from "./totals";

// The v2 suite (`money.test.ts`), ported case for case with the same expected
// numbers: v3 keeps every totals rule. What changed is the input — quantities
// and rates are decimal strings, `paid` sums payment records — and that the
// currency no longer matters: every amount is already in minor units, so
// rounding is to the minor unit whatever the exponent. The JPY and BHD cases
// stay to show it.

function line(partial: Partial<Line> & { taxPct?: string }): Line {
  const { taxPct = "0", ...rest } = partial;
  return {
    id: "x",
    title: "t",
    quantity: "1",
    unit: "C62",
    unitPrice: 0,
    tax: { category: taxPct === "0" ? "Z" : "S", rate: taxPct },
    citations: [],
    custom: {},
    ...rest,
  };
}

const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };

/** Payment records against the document, one per amount. */
function payments(...amounts: number[]): Payment[] {
  return amounts.map((amount, i) => ({
    id: `pay${i}`,
    documentId: "doc",
    amount,
    date: "2026-10-01",
    lastChange: STAMP,
  }));
}

// Typed with the record's own types, so each case is a document's real parts.
function totals(input: { lines?: Line[]; discount?: Discount; paid?: number[] }) {
  const { paid = [], ...document } = input;
  return computeTotals({ id: "doc", lines: [], ...document }, payments(...paid));
}

describe("lineAmount", () => {
  it("multiplies quantity × unit price", () => {
    expect(lineAmount({ quantity: "2", unitPrice: 1050 })).toBe(2100);
  });
  it("supports fractional quantities", () => {
    expect(lineAmount({ quantity: "1.5", unitPrice: 1000 })).toBe(1500);
  });
  it("rounds half-up to the minor unit", () => {
    // 0.333 × $0.01 = 0.00333 → $0.00; 1.5 × $0.01 = 0.015 → $0.02
    expect(lineAmount({ quantity: "0.333", unitPrice: 1 })).toBe(0);
    expect(lineAmount({ quantity: "1.5", unitPrice: 1 })).toBe(2);
  });
});

describe("computeTotals (USD, 2-decimal)", () => {
  it("computes an empty invoice as zeros", () => {
    expect(totals({})).toMatchObject({
      subtotal: 0,
      discountAmount: 0,
      taxAmount: 0,
      hasTax: false,
      total: 0,
      paid: 0,
      balanceDue: 0,
    });
  });

  it("computes subtotal and per-line tax", () => {
    const t = totals({
      lines: [
        line({ quantity: "2", unitPrice: 1000, taxPct: "10" }), // 2000, tax 200
        line({ quantity: "1", unitPrice: 500 }), // 500, no tax
      ],
    });
    expect(t.subtotal).toBe(2500);
    expect(t.taxAmount).toBe(200);
    expect(t.hasTax).toBe(true);
    expect(t.total).toBe(2700);
    expect(t.balanceDue).toBe(2700);
  });

  it("applies percentage discounts with half-up rounding", () => {
    const t = totals({
      lines: [line({ quantity: "1", unitPrice: 9999 })],
      discount: { kind: "percent", rate: "10" }, // 999.9 → 1000
    });
    expect(t.discountAmount).toBe(1000);
    expect(t.total).toBe(8999);
  });

  it("supports fractional percentages", () => {
    const t = totals({
      lines: [line({ quantity: "1", unitPrice: 10000 })],
      discount: { kind: "percent", rate: "12.5" },
    });
    expect(t.discountAmount).toBe(1250);
  });

  it("prorates fixed discounts across lines before tax, without drift", () => {
    const t = totals({
      lines: [
        line({ quantity: "1", unitPrice: 1000, taxPct: "10" }),
        line({ quantity: "1", unitPrice: 2000, taxPct: "10" }),
        line({ quantity: "1", unitPrice: 3000, taxPct: "10" }),
      ],
      discount: { kind: "fixed", amount: 1000 },
    });
    // allocate(1000, [1000,2000,3000]) → [166, 333, 501] (sums exactly): the
    // truncated shares leave 1 over, which goes to the largest line. That is
    // what dinero.js returns for v2 too; v2's comment here said [167, 333, 500],
    // which its test never asserted and which gives the same tax.
    // taxable bases 834 / 1667 / 2499 → tax 83 + 167 + 250 = 500
    expect(t.subtotal).toBe(6000);
    expect(t.discountAmount).toBe(1000);
    expect(t.taxAmount).toBe(500);
    expect(t.total).toBe(5500);
    expect(t.lines.map((l) => l.discountShare)).toEqual([166, 333, 501]);
  });

  it("subtracts what was paid from the total", () => {
    const t = totals({
      lines: [line({ quantity: "1", unitPrice: 5000 })],
      paid: [2000],
    });
    expect(t.balanceDue).toBe(3000);
  });
});

describe("computeTotals with negative (credit) lines", () => {
  // Regression: `allocate` rejects negative and all-zero ratio sets, so a
  // credit line plus any discount used to throw straight through the editor
  // render path. computeTotals must never throw, for any input.
  it("does not throw on a credit line + discount", () => {
    expect(() =>
      totals({
        lines: [line({ unitPrice: 10000 }), line({ unitPrice: -2500 })],
        discount: { kind: "percent", rate: "10" },
      }),
    ).not.toThrow();
  });

  it("prorates the discount across positive lines only", () => {
    const t = totals({
      lines: [
        line({ unitPrice: 10000, taxPct: "10" }), // +100.00
        line({ unitPrice: -2500, taxPct: "10" }), // −25.00 credit
      ],
      discount: { kind: "fixed", amount: 1000 }, // −10.00, all onto the positive line
    });
    expect(t.subtotal).toBe(7500);
    expect(t.discountAmount).toBe(1000);
    // Positive line's base 10000−1000 = 9000 → 900; credit keeps its own base
    // −2500 → −250. Net tax 650.
    expect(t.taxAmount).toBe(650);
    expect(t.total).toBe(7150);
  });

  it("skips proration when every line is negative", () => {
    const t = totals({
      lines: [line({ unitPrice: -1000, taxPct: "10" }), line({ unitPrice: -2000, taxPct: "10" })],
      discount: { kind: "fixed", amount: 500 },
    });
    expect(t.subtotal).toBe(-3000);
    expect(t.discountAmount).toBe(500);
    // No positive line to absorb the discount: each line taxes its own amount.
    expect(t.taxAmount).toBe(-300);
    expect(t.total).toBe(-3800);
  });

  it("skips proration when every line is zero", () => {
    const t = totals({
      lines: [line({ unitPrice: 0, taxPct: "10" }), line({ quantity: "0", unitPrice: 5000 })],
      discount: { kind: "fixed", amount: 500 },
    });
    expect(t.subtotal).toBe(0);
    expect(t.taxAmount).toBe(0);
    expect(t.total).toBe(-500);
  });

  it("handles a discount larger than the subtotal", () => {
    const t = totals({
      lines: [line({ unitPrice: 1000, taxPct: "20" })],
      discount: { kind: "fixed", amount: 5000 },
    });
    expect(t.subtotal).toBe(1000);
    expect(t.discountAmount).toBe(5000);
    // Over-discounting drives the taxable base negative, same as an all-credit
    // invoice — the result is a credit note, not a clamped zero.
    expect(t.taxAmount).toBe(-800);
    expect(t.total).toBe(-4800);
  });

  it("nets to zero when a credit cancels a charge", () => {
    const t = totals({
      lines: [line({ unitPrice: 5000 }), line({ unitPrice: -5000 })],
      discount: { kind: "percent", rate: "10" },
    });
    expect(t.subtotal).toBe(0);
    expect(t.discountAmount).toBe(0);
    expect(t.total).toBe(0);
  });
});

describe("computeTotals (JPY, 0-decimal)", () => {
  it("stays in whole yen", () => {
    const t = totals({
      lines: [line({ quantity: "3", unitPrice: 400, taxPct: "8" })],
      discount: { kind: "percent", rate: "10" },
    });
    // subtotal 1200, discount 120, base 1080, tax 86.4 → 86
    expect(t.subtotal).toBe(1200);
    expect(t.discountAmount).toBe(120);
    expect(t.taxAmount).toBe(86);
    expect(t.total).toBe(1166);
  });
});

describe("computeTotals (BHD, 3-decimal)", () => {
  it("uses 3 minor-unit decimals", () => {
    const t = totals({ lines: [line({ unitPrice: 1000, taxPct: "10" })] }); // 1.000 BHD
    expect(t.subtotal).toBe(1000);
    expect(t.taxAmount).toBe(100);
    expect(t.total).toBe(1100);
  });

  it("rounds tax at the 3rd decimal", () => {
    const t = totals({ lines: [line({ unitPrice: 1015, taxPct: "5" })] }); // 50.75 fils → 51
    expect(t.taxAmount).toBe(51);
  });
});

// Beyond v2.

describe("payments", () => {
  it("are summed into paid", () => {
    const t = totals({
      lines: [line({ unitPrice: 10000 })],
      paid: [2500, 1500],
    });
    expect(t.paid).toBe(4000);
    expect(t.balanceDue).toBe(6000);
  });

  it("can exceed the total: the balance goes negative, it is not clamped", () => {
    const t = totals({
      lines: [line({ unitPrice: 1000 })],
      paid: [1500],
    });
    expect(t.balanceDue).toBe(-500);
  });
});

describe("payments as records (R11)", () => {
  const STAMP = { hlc: { ms: 1, counter: 0 }, deviceId: "d" };
  const paid = (amount: number, deletedAt?: string, documentId = "doc") => ({
    id: `p${amount}`,
    documentId,
    amount,
    date: "2026-10-01",
    lastChange: STAMP,
    ...(deletedAt !== undefined ? { deletedAt } : {}),
  });

  it("are passed alongside the document; paid sums the live ones", () => {
    const doc = { id: "doc", lines: [line({ unitPrice: 10000 })] };
    const t = computeTotals(doc, [paid(3000), paid(-500), paid(9999, "2026-10-02T00:00:00.000Z")]);
    // 3000 received, 500 refunded; the deleted payment counts for nothing.
    expect(t.paid).toBe(2500);
    expect(t.balanceDue).toBe(7500);
  });

  it("total the same way for a draft and an issued document", () => {
    const lines = [line({ unitPrice: 10000 })];
    const draft = { id: "doc", status: "draft", lines };
    const issued = { id: "doc", status: "issued", number: "ACME-26-0001", lines };
    expect(computeTotals(issued, [paid(4000)])).toEqual(computeTotals(draft, [paid(4000)]));
    expect(computeTotals(draft, []).paid).toBe(0);
  });

  it("sums only the payments recorded against this document (S3)", () => {
    // A caller that passes a wider list — every payment of a client, say —
    // must not see another document's money counted here.
    const doc = { id: "doc", lines: [line({ unitPrice: 10000 })] };
    const t = computeTotals(doc, [paid(3000), paid(1_000_000, undefined, "another-doc")]);
    expect(t.paid).toBe(3000);
    expect(computeTotals({ lines: doc.lines } as never, [paid(3000)]).paid).toBe(0);
  });
});

describe("exact decimals", () => {
  it("multiply quantities that binary floating point cannot hold", () => {
    // 1.005 × 100 is exactly 100.5, which rounds half-up to 101. In binary
    // floating point it is 100.49999999999999, which rounds to 100.
    expect(lineAmount({ quantity: "1.005", unitPrice: 100 })).toBe(101);
    expect(lineAmount({ quantity: "1.005", unitPrice: 1 })).toBe(1); // 1.005 → 1
    expect(lineAmount({ quantity: "2.5", unitPrice: 1 })).toBe(3); // exactly half → up
    expect(lineAmount({ quantity: "0.000001", unitPrice: 500_000 })).toBe(1); // 0.5 → 1
    expect(lineAmount({ quantity: "999999999.999999", unitPrice: 1 })).toBe(1_000_000_000);
  });

  it("apply decimal tax rates exactly", () => {
    const vat = (rate: string, unitPrice: number) =>
      totals({ lines: [line({ unitPrice, taxPct: rate })] }).taxAmount;
    expect(vat("5.5", 10000)).toBe(550); // France, reduced
    expect(vat("8.1", 10000)).toBe(810); // Switzerland, standard
    expect(vat("8.875", 10000)).toBe(888); // New York City: 887.5 → 888
    expect(vat("8.1", 1234)).toBe(100); // 99.954 → 100
    expect(vat("2.1", 50)).toBe(1); // 1.05 → 1
  });

  it("round a credit line's half-way tax up, toward +∞, as v2 did", () => {
    // −250 × 10% = −25 exactly; −15 × 10% = −1.5 → −1 (half-up is toward +∞).
    expect(totals({ lines: [line({ unitPrice: -15, taxPct: "10" })] }).taxAmount).toBe(-1);
    expect(totals({ lines: [line({ unitPrice: -16, taxPct: "10" })] }).taxAmount).toBe(-2);
  });
});

describe("a percentage discount on a negative subtotal", () => {
  it("is a negative amount, applied to the total but prorated to no line", () => {
    // 10% off a −10.00 credit moves 10% less money: −1.00 discount, −9.00 total.
    // Nothing is prorated (the subtotal is not positive), so the tax base of
    // each line stays its own amount.
    const t = totals({
      lines: [line({ unitPrice: -1000, taxPct: "10" })],
      discount: { kind: "percent", rate: "10" },
    });
    const amounts = [t.subtotal, t.discountAmount, t.taxAmount, t.total];
    expect(amounts).toEqual([-1000, -100, -100, -1000]);
    expect(t.lines[0]!.discountShare).toBe(0);
  });
});

describe("showsTax", () => {
  it("shows the Tax column and line when a rate is set, or when forced on", () => {
    expect(showsTax({}, { hasTax: false })).toBe(false);
    expect(showsTax({}, { hasTax: true })).toBe(true);
    expect(showsTax({ showTax: true }, { hasTax: false })).toBe(true);
  });
});

describe("line breakdown", () => {
  it("reports each line's amount, discount share, tax base and tax", () => {
    const t = totals({
      lines: [
        line({ quantity: "2", unitPrice: 3000, taxPct: "20" }),
        line({ quantity: "1", unitPrice: -1000, taxPct: "20" }),
      ],
      discount: { kind: "fixed", amount: 600 },
    });
    expect(t.lines).toEqual([
      { amount: 6000, discountShare: 600, taxBase: 5400, tax: 1080 },
      { amount: -1000, discountShare: 0, taxBase: -1000, tax: -200 },
    ]);
  });

  it("gives the leftover units to the largest lines, not the largest remainders (R8)", () => {
    // 99 over [2, 2, 96]: exact shares 1.98, 1.98, 95.04; truncated 1, 1, 95,
    // 2 left over. Largest lines first: 96 then the first 2 → [2, 1, 96].
    // (Largest remainder would give [2, 2, 95].) This is dinero.js's
    // allocate, which v2 uses, so v3 keeps it.
    const t = totals({
      lines: [line({ unitPrice: 2 }), line({ unitPrice: 2 }), line({ unitPrice: 96 })],
      discount: { kind: "fixed", amount: 99 },
    });
    expect(t.lines.map((l) => l.discountShare)).toEqual([2, 1, 96]);
  });

  it("gives tied lines the remainder in order", () => {
    // allocate(10, [1, 1, 1]) → 3 each, the remaining 1 to the first.
    const t = totals({
      lines: [line({ unitPrice: 1 }), line({ unitPrice: 1 }), line({ unitPrice: 1 })],
      discount: { kind: "fixed", amount: 10 },
    });
    expect(t.lines.map((l) => l.discountShare)).toEqual([4, 3, 3]);
  });
});

describe("never throws", () => {
  it("on input that slipped past the schema", () => {
    // Every value here is one the schema refuses; the render path still renders.
    const bad = {
      id: "doc",
      lines: [
        { quantity: "abc", unitPrice: Number.NaN, tax: { rate: "x" } },
        { quantity: "1e3", unitPrice: 1.5, tax: { rate: "-0" } },
        { quantity: "1", unitPrice: Number.POSITIVE_INFINITY, tax: { rate: "20" } },
      ],
      discount: { kind: "fixed" as const, amount: -1 },
    };
    const badPayments = [{ documentId: "doc", amount: Number.NaN }];
    expect(() => computeTotals(bad, badPayments)).not.toThrow();
    expect(() =>
      computeTotals({ ...bad, discount: { kind: "percent", rate: "nope" } }, badPayments),
    ).not.toThrow();
  });
});
