import { describe, expect, it } from "vitest";
import { computeTotals, formatMoney, formatMoneyPlain, lineAmount, toScaled } from "./money";
import type { LineItem } from "./types";

function item(partial: Partial<LineItem>): LineItem {
  return {
    id: "x",
    title: "t",
    qty: 1,
    unitPrice: 0,
    taxPct: 0,
    annexRefs: [],
    ...partial,
  };
}

describe("toScaled", () => {
  it("handles integers and decimals exactly", () => {
    expect(toScaled(3)).toEqual({ amount: 3, scale: 0 });
    expect(toScaled(1.5)).toEqual({ amount: 15, scale: 1 });
    expect(toScaled(12.5)).toEqual({ amount: 125, scale: 1 });
    expect(toScaled(0.1)).toEqual({ amount: 1, scale: 1 });
    expect(toScaled(-2.25)).toEqual({ amount: -225, scale: 2 });
  });
});

describe("lineAmount", () => {
  it("multiplies qty × unitPrice", () => {
    expect(lineAmount({ qty: 2, unitPrice: 1050 }, "USD")).toBe(2100);
  });
  it("supports fractional quantities", () => {
    expect(lineAmount({ qty: 1.5, unitPrice: 1000 }, "USD")).toBe(1500);
  });
  it("rounds half-up to the currency exponent", () => {
    // 0.333 × $0.01 = 0.00333 → $0.00; 1.5 × $0.01 = 0.015 → $0.02
    expect(lineAmount({ qty: 0.333, unitPrice: 1 }, "USD")).toBe(0);
    expect(lineAmount({ qty: 1.5, unitPrice: 1 }, "USD")).toBe(2);
  });
});

describe("computeTotals (USD, 2-decimal)", () => {
  it("computes an empty invoice as zeros", () => {
    const t = computeTotals({ items: [], currency: "USD" });
    expect(t).toMatchObject({
      subtotal: 0,
      discountAmt: 0,
      taxAmt: 0,
      hasTax: false,
      total: 0,
      paid: 0,
      balanceDue: 0,
    });
  });

  it("computes subtotal and per-line tax", () => {
    const t = computeTotals({
      items: [
        item({ qty: 2, unitPrice: 1000, taxPct: 10 }), // 2000, tax 200
        item({ qty: 1, unitPrice: 500 }), // 500, no tax
      ],
      currency: "USD",
    });
    expect(t.subtotal).toBe(2500);
    expect(t.taxAmt).toBe(200);
    expect(t.hasTax).toBe(true);
    expect(t.total).toBe(2700);
    expect(t.balanceDue).toBe(2700);
  });

  it("applies percentage discounts with half-up rounding", () => {
    const t = computeTotals({
      items: [item({ qty: 1, unitPrice: 9999 })],
      discount: { kind: "pct", value: 10 }, // 999.9 → 1000
      currency: "USD",
    });
    expect(t.discountAmt).toBe(1000);
    expect(t.total).toBe(8999);
  });

  it("supports fractional percentages", () => {
    const t = computeTotals({
      items: [item({ qty: 1, unitPrice: 10000 })],
      discount: { kind: "pct", value: 12.5 },
      currency: "USD",
    });
    expect(t.discountAmt).toBe(1250);
  });

  it("prorates fixed discounts across lines before tax, without drift", () => {
    const t = computeTotals({
      items: [
        item({ qty: 1, unitPrice: 1000, taxPct: 10 }),
        item({ qty: 1, unitPrice: 2000, taxPct: 10 }),
        item({ qty: 1, unitPrice: 3000, taxPct: 10 }),
      ],
      discount: { kind: "fixed", value: 1000 },
      currency: "USD",
    });
    // allocate(1000, [1000,2000,3000]) → [167, 333, 500] (sums exactly)
    // taxable bases 833 / 1667 / 2500 → tax 83 + 167 + 250 = 500
    expect(t.subtotal).toBe(6000);
    expect(t.discountAmt).toBe(1000);
    expect(t.taxAmt).toBe(500);
    expect(t.total).toBe(5500);
  });

  it("subtracts paid from total", () => {
    const t = computeTotals({
      items: [item({ qty: 1, unitPrice: 5000 })],
      paid: 2000,
      currency: "USD",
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
      computeTotals({
        items: [
          item({ qty: 1, unitPrice: 10000 }),
          item({ qty: 1, unitPrice: -2500 }),
        ],
        discount: { kind: "pct", value: 10 },
        currency: "USD",
      }),
    ).not.toThrow();
  });

  it("prorates the discount across positive lines only", () => {
    const t = computeTotals({
      items: [
        item({ qty: 1, unitPrice: 10000, taxPct: 10 }), // +100.00
        item({ qty: 1, unitPrice: -2500, taxPct: 10 }), // −25.00 credit
      ],
      discount: { kind: "fixed", value: 1000 }, // −10.00, all onto the positive line
      currency: "USD",
    });
    expect(t.subtotal).toBe(7500);
    expect(t.discountAmt).toBe(1000);
    // Positive line's base 10000−1000 = 9000 → 900; credit keeps its own base
    // −2500 → −250. Net tax 650.
    expect(t.taxAmt).toBe(650);
    expect(t.total).toBe(7150);
  });

  it("skips proration when every line is negative", () => {
    const t = computeTotals({
      items: [
        item({ qty: 1, unitPrice: -1000, taxPct: 10 }),
        item({ qty: 1, unitPrice: -2000, taxPct: 10 }),
      ],
      discount: { kind: "fixed", value: 500 },
      currency: "USD",
    });
    expect(t.subtotal).toBe(-3000);
    expect(t.discountAmt).toBe(500);
    // No positive line to absorb the discount: each line taxes its own amount.
    expect(t.taxAmt).toBe(-300);
    expect(t.total).toBe(-3800);
  });

  it("skips proration when every line is zero", () => {
    const t = computeTotals({
      items: [item({ qty: 1, unitPrice: 0, taxPct: 10 }), item({ qty: 0, unitPrice: 5000 })],
      discount: { kind: "fixed", value: 500 },
      currency: "USD",
    });
    expect(t.subtotal).toBe(0);
    expect(t.taxAmt).toBe(0);
    expect(t.total).toBe(-500);
  });

  it("handles a discount larger than the subtotal", () => {
    const t = computeTotals({
      items: [item({ qty: 1, unitPrice: 1000, taxPct: 20 })],
      discount: { kind: "fixed", value: 5000 },
      currency: "USD",
    });
    expect(t.subtotal).toBe(1000);
    expect(t.discountAmt).toBe(5000);
    // Over-discounting drives the taxable base negative, same as an all-credit
    // invoice — the result is a credit note, not a clamped zero.
    expect(t.taxAmt).toBe(-800);
    expect(t.total).toBe(-4800);
  });

  it("nets to zero when a credit cancels a charge", () => {
    const t = computeTotals({
      items: [item({ qty: 1, unitPrice: 5000 }), item({ qty: 1, unitPrice: -5000 })],
      discount: { kind: "pct", value: 10 },
      currency: "USD",
    });
    expect(t.subtotal).toBe(0);
    expect(t.discountAmt).toBe(0);
    expect(t.total).toBe(0);
  });
});

describe("computeTotals (JPY, 0-decimal)", () => {
  it("stays in whole yen", () => {
    const t = computeTotals({
      items: [item({ qty: 3, unitPrice: 400, taxPct: 8 })],
      discount: { kind: "pct", value: 10 },
      currency: "JPY",
    });
    // subtotal 1200, discount 120, base 1080, tax 86.4 → 86
    expect(t.subtotal).toBe(1200);
    expect(t.discountAmt).toBe(120);
    expect(t.taxAmt).toBe(86);
    expect(t.total).toBe(1166);
  });
});

describe("computeTotals (BHD, 3-decimal)", () => {
  it("uses 3 minor-unit decimals", () => {
    const t = computeTotals({
      items: [item({ qty: 1, unitPrice: 1000, taxPct: 10 })], // 1.000 BHD
      currency: "BHD",
    });
    expect(t.subtotal).toBe(1000);
    expect(t.taxAmt).toBe(100);
    expect(t.total).toBe(1100);
  });

  it("rounds tax at the 3rd decimal", () => {
    const t = computeTotals({
      items: [item({ qty: 1, unitPrice: 1015, taxPct: 5 })], // 50.75 mils → 51
      currency: "BHD",
    });
    expect(t.taxAmt).toBe(51);
  });
});

describe("formatMoney", () => {
  it("formats with English grouping", () => {
    expect(formatMoney(123456, "USD")).toBe("$1,234.56");
    expect(formatMoney(1235, "JPY")).toBe("¥1,235");
    expect(formatMoney(-50, "USD")).toBe("-$0.50");
  });
});

describe("formatMoneyPlain", () => {
  it("drops the symbol but keeps the currency's own precision", () => {
    expect(formatMoneyPlain(123456, "USD")).toBe("1,234.56");
    expect(formatMoneyPlain(123456, "MAD")).toBe("1,234.56");
    expect(formatMoneyPlain(1235, "JPY")).toBe("1,235");
    expect(formatMoneyPlain(1234567, "BHD")).toBe("1,234.567");
  });

  it("keeps the sign", () => {
    expect(formatMoneyPlain(-5000, "USD")).toBe("-50.00");
  });

  it("leaves no symbol behind, wherever the locale would place it", () => {
    for (const code of ["USD", "MAD", "EUR", "JPY", "BHD"]) {
      expect(formatMoneyPlain(123456, code)).toMatch(/^-?[\d,.]+$/);
    }
  });
});
