import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeTotals as computeTotalsV2 } from "../money";
import type { Discount as DiscountV2, LineItem } from "../types";
import { CURRENCY_CODES, type CurrencyCode } from "./currency";
import { pow10, toScaled } from "./decimal";
import { DocumentSchema, type DraftDocument } from "./document";
import type { Discount, Line } from "./line";
import { PaymentSchema, type Payment } from "./payment";
import { MAX_AMOUNT } from "./scalars";
import { amountBoundProblem, computeTotals, type DocumentTotals } from "./totals";

// Property tests over **schema-valid** documents. Every generated document is
// asserted valid — not filtered — so a generator that drifts outside the
// schema fails loudly instead of quietly testing nothing.

/** units × 10^-scale as a canonical decimal string. */
function decimal(units: number | bigint, scale: number): string {
  const digits = BigInt(units).toString().padStart(scale + 1, "0");
  if (scale === 0) return digits;
  const int = digits.slice(0, -scale);
  const frac = digits.slice(-scale).replace(/0+$/, "");
  return frac === "" ? int : `${int}.${frac}`;
}

/** A decimal with up to `maxScale` places, from 0 to `max`. */
const decimalUpTo = (max: number, maxScale: number) =>
  fc
    .integer({ min: 0, max: maxScale })
    .chain((scale) =>
      fc.integer({ min: 0, max: max * 10 ** scale }).map((units) => decimal(units, scale)),
    );

const quantity = fc.oneof(decimalUpTo(1000, 6), fc.constantFrom("0", "1", "0.5", "2.5", "0.333"));
const integerQuantity = fc.integer({ min: 0, max: 1000 }).map(String);
const rate = fc.oneof(
  fc.constant("0"),
  fc.constantFrom("5.5", "8.1", "20", "8.875", "6.9375", "100", "2.1"),
  decimalUpTo(100, 4),
);
const price = fc.oneof(
  fc.integer({ min: -10_000_000, max: 10_000_000 }),
  fc.integer({ min: -1000, max: 1000 }),
);
const currency: fc.Arbitrary<CurrencyCode> = fc.oneof(
  fc.constantFrom<CurrencyCode>("JPY", "USD", "BHD"),
  fc.constantFrom(...CURRENCY_CODES),
);
/** Payments and refunds, some of them deleted (tombstoned), which count for nothing. */
interface PaymentParts {
  amount: number;
  deleted: boolean;
}
const paymentParts = (max: number) =>
  fc.record({
    amount: fc.integer({ min: -max, max }).filter((a) => a !== 0),
    deleted: fc.boolean(),
  });
const payments: fc.Arbitrary<PaymentParts[]> = fc.array(paymentParts(1_000_000_000), {
  maxLength: 4,
});
const fixed = (amount: number): Discount => ({ kind: "fixed", amount });
const discount: fc.Arbitrary<Discount | undefined> = fc.option(
  fc.oneof(
    rate.map((r): Discount => ({ kind: "percent", rate: r })),
    fc.integer({ min: 0, max: 1_000_000_000 }).map(fixed),
  ),
  { nil: undefined },
);

interface LineParts {
  quantity: string;
  unitPrice: number;
  rate: string;
}
const lineParts = (q: fc.Arbitrary<string>, p: fc.Arbitrary<number>) =>
  fc.record({ quantity: q, unitPrice: p, rate });

function toLine(parts: LineParts, i: number): Line {
  return {
    id: `l${i}`,
    title: "",
    quantity: parts.quantity,
    unit: "C62",
    unitPrice: parts.unitPrice,
    tax: { category: parts.rate === "0" ? "Z" : "S", rate: parts.rate },
    citations: [],
    custom: {},
  };
}

const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };

function toPayment({ amount, deleted }: PaymentParts, i: number): Payment {
  return {
    id: `pay${i}`,
    documentId: "doc",
    amount,
    date: "2026-10-25",
    lastChange: STAMP,
    ...(deleted ? { deletedAt: "2026-10-26T09:00:00.000Z" } : {}),
  };
}

function toDocument(parts: {
  lines: LineParts[];
  discount: Discount | undefined;
  currency: CurrencyCode;
}): DraftDocument {
  return {
    id: "doc",
    kind: "invoice",
    status: "draft",
    businessId: "biz",
    seller: { name: "", address: { lines: [] }, taxIds: [] },
    issueDate: "2026-10-25",
    currency: parts.currency,
    language: "en",
    columns: [],
    lines: parts.lines.map(toLine),
    ...(parts.discount !== undefined ? { discount: parts.discount } : {}),
    annexes: [],
    designId: "classic",
    paperSize: "a4",
    createdAt: "2026-10-25T09:00:00.000Z",
    lastChange: STAMP,
  };
}

/** What the totals are computed from: a document and the payments against it. */
interface Case {
  doc: DraftDocument;
  payments: Payment[];
}

function toCase(parts: {
  lines: LineParts[];
  discount: Discount | undefined;
  payments: PaymentParts[];
  currency: CurrencyCode;
}): Case {
  return { doc: toDocument(parts), payments: parts.payments.map(toPayment) };
}

/** Any mix of charges and credit lines. */
const general = fc
  .record({
    lines: fc.array(lineParts(quantity, price), { maxLength: 12 }),
    discount,
    payments,
    currency,
  })
  .map(toCase);

/** Charges cancelled exactly by credit lines: the subtotal is 0. */
const zeroSubtotal = fc
  .record({
    lines: fc.array(lineParts(integerQuantity, price), { minLength: 1, maxLength: 6 }),
    discount,
    payments,
    currency,
  })
  .map((p) => {
    const credits = p.lines.map((l) => ({ ...l, unitPrice: -l.unitPrice }));
    return toCase({ ...p, lines: [...p.lines, ...credits] });
  });

/** A fixed discount larger than any subtotal these lines can reach (12 × 1000 × 10^7). */
const discountOverSubtotal = fc
  .record({
    lines: fc.array(lineParts(quantity, price), { minLength: 1, maxLength: 12 }),
    discount: fc.integer({ min: 2e11, max: 1e12 }).map(fixed),
    payments,
    currency,
  })
  .map(toCase);

/** Only credit lines. */
const allCredit = fc
  .record({
    lines: fc.array(lineParts(quantity, fc.integer({ min: -10_000_000, max: -1 })), {
      minLength: 1,
      maxLength: 8,
    }),
    discount,
    payments,
    currency,
  })
  .map(toCase);

const anyDocument = fc.oneof(general, zeroSubtotal, discountOverSubtotal, allCredit);

/**
 * What a property's runs covered, checked when they are over: a property that
 * passes because a case never came up proves nothing. Each property keeps its
 * own counts and checks them in its own test, so running one property alone
 * (`vitest -t`) checks that one alone.
 *
 * The conditions are the ones the totals rules turn on, read off the computed
 * totals — not what a generator meant to produce: a negative unit price at
 * quantity 0 is no credit line. No currency is counted: `computeTotals` never
 * sees the currency (amounts are already minor units), so its exponent cannot
 * change a result; the generators still draw every currency, for the
 * documents' schema.
 */
function coverage() {
  const seen = {
    "a credit line (a negative line amount)": 0,
    "credits cancelling charges to a zero subtotal": 0,
    "a discount larger than a positive subtotal": 0,
    "a discount prorated across lines": 0,
    "a discount with nothing to prorate over": 0,
    "a refund (a negative payment)": 0,
    "a deleted payment": 0,
  };
  return {
    record({ doc, payments }: Case, t: DocumentTotals): void {
      const amounts = t.lines.map((l) => l.amount);
      if (amounts.some((a) => a < 0)) seen["a credit line (a negative line amount)"]++;
      if (t.subtotal === 0 && amounts.some((a) => a !== 0)) {
        seen["credits cancelling charges to a zero subtotal"]++;
      }
      if (t.subtotal > 0 && t.discountAmount > t.subtotal) {
        seen["a discount larger than a positive subtotal"]++;
      }
      if (t.lines.some((l) => l.discountShare !== 0)) seen["a discount prorated across lines"]++;
      if (doc.discount !== undefined && t.discountAmount !== 0 && t.subtotal <= 0) {
        seen["a discount with nothing to prorate over"]++;
      }
      const live = payments.filter((p) => p.deletedAt === undefined);
      if (live.some((p) => p.amount < 0)) seen["a refund (a negative payment)"]++;
      if (payments.some((p) => p.deletedAt !== undefined)) seen["a deleted payment"]++;
    },
    check(): void {
      for (const [what, count] of Object.entries(seen)) {
        expect(count, `never generated: ${what}`).toBeGreaterThan(0);
      }
    },
  };
}

function assertValid({ doc, payments }: Case): void {
  const r = DocumentSchema.safeParse(doc);
  if (!r.success) throw new Error(`Generated an invalid document: ${r.error.message}`);
  for (const payment of payments) {
    const p = PaymentSchema.safeParse(payment);
    if (!p.success) throw new Error(`Generated an invalid payment: ${p.error.message}`);
  }
}

const big = (n: number) => BigInt(n);
const sumBig = (values: number[]) => values.reduce((s, v) => s + BigInt(v), 0n);

const RUNS = { numRuns: 400 };

describe("computeTotals, for every schema-valid document", () => {
  it("never throws, and every amount is an exact integer within the bound", () => {
    const cover = coverage();
    fc.assert(
      fc.property(anyDocument, ({ doc, payments }) => {
        assertValid({ doc, payments });
        const t = computeTotals(doc, payments);
        cover.record({ doc, payments }, t);
        const amounts = [
          ...t.lines.flatMap((l) => [l.amount, l.discountShare, l.taxBase, l.tax]),
          t.subtotal,
          t.discountAmount,
          t.taxAmount,
          t.total,
          t.paid,
          t.balanceDue,
        ];
        for (const a of amounts) {
          expect(Number.isSafeInteger(a)).toBe(true);
          expect(Math.abs(a)).toBeLessThanOrEqual(MAX_AMOUNT);
        }
      }),
      RUNS,
    );
    cover.check();
  });

  it("splits the discount so the lines' shares sum to it exactly", () => {
    const cover = coverage();
    fc.assert(
      fc.property(anyDocument, ({ doc, payments }) => {
        assertValid({ doc, payments });
        const t = computeTotals(doc, payments);
        cover.record({ doc, payments }, t);
        const shares = t.lines.map((l) => l.discountShare);
        const anyPositive = t.lines.some((l) => l.amount > 0);
        if (t.subtotal > 0 && t.discountAmount !== 0 && anyPositive) {
          expect(sumBig(shares)).toBe(big(t.discountAmount));
          // Only charges carry a share; a credit line keeps its own amount as its base.
          t.lines.forEach((l) => {
            if (l.amount <= 0) expect(l.discountShare).toBe(0);
            else expect(l.discountShare).toBeGreaterThanOrEqual(0);
          });
        } else {
          expect(shares.every((s) => s === 0)).toBe(true);
        }
      }),
      RUNS,
    );
    cover.check();
  });

  it("adds up: subtotal, tax, total and balance follow from the lines", () => {
    const cover = coverage();
    fc.assert(
      fc.property(anyDocument, ({ doc, payments }) => {
        assertValid({ doc, payments });
        const t = computeTotals(doc, payments);
        cover.record({ doc, payments }, t);
        expect(big(t.subtotal)).toBe(sumBig(t.lines.map((l) => l.amount)));
        expect(big(t.taxAmount)).toBe(sumBig(t.lines.map((l) => l.tax)));
        t.lines.forEach((l) => expect(big(l.taxBase)).toBe(big(l.amount) - big(l.discountShare)));
        expect(big(t.total)).toBe(big(t.subtotal) - big(t.discountAmount) + big(t.taxAmount));
        const live = payments.filter((p) => p.deletedAt === undefined);
        expect(big(t.paid)).toBe(sumBig(live.map((p) => p.amount)));
        expect(big(t.balanceDue)).toBe(big(t.total) - big(t.paid));
        expect(t.hasTax).toBe(doc.lines.some((l) => toScaled(l.tax.rate).units !== 0n));
      }),
      RUNS,
    );
    cover.check();
  });

  it("rounds each line amount and each tax to the nearest minor unit, halves up", () => {
    // Checked against the definition, in exact rationals: the rounded value r
    // of x = n / d satisfies -1/2 < r − x <= 1/2, i.e. −d < 2(r·d − n) <= d.
    const roundsHalfUp = (r: bigint, n: bigint, d: bigint) => {
      const twice = 2n * (r * d - n);
      return -d < twice && twice <= d;
    };
    const cover = coverage();
    fc.assert(
      fc.property(anyDocument, ({ doc, payments }) => {
        assertValid({ doc, payments });
        const t = computeTotals(doc, payments);
        cover.record({ doc, payments }, t);
        doc.lines.forEach((line, i) => {
          const q = toScaled(line.quantity);
          const l = t.lines[i]!;
          const product = big(line.unitPrice) * q.units;
          expect(roundsHalfUp(big(l.amount), product, pow10(q.scale))).toBe(true);
          const r = toScaled(line.tax.rate);
          expect(roundsHalfUp(big(l.tax), big(l.taxBase) * r.units, pow10(r.scale + 2))).toBe(true);
        });
      }),
      RUNS,
    );
    cover.check();
  });
});

describe("at the bounds", () => {
  // Amounts near 10^15, quantities near 10^9: products and allocation
  // intermediates reach 10^30, far past what a float holds exactly.
  const huge = fc
    .record({
      lines: fc.array(
        fc.record({
          quantity: fc.oneof(fc.constant("1"), decimalUpTo(1, 6), fc.constant("999999999.999999")),
          unitPrice: fc.oneof(
            fc.integer({ min: -MAX_AMOUNT, max: MAX_AMOUNT }),
            fc.integer({ min: -1_000_000, max: 1_000_000 }),
          ),
          rate,
        }),
        { minLength: 1, maxLength: 3 },
      ),
      discount: fc.option(
        fc.oneof(
          rate.map((r): Discount => ({ kind: "percent", rate: r })),
          fc.integer({ min: 0, max: MAX_AMOUNT }).map(fixed),
        ),
        { nil: undefined },
      ),
      payments: fc.array(paymentParts(MAX_AMOUNT), { maxLength: 2 }),
      currency,
    })
    .map(toCase);

  it("every number is still exact for each document the schema lets through", () => {
    let accepted = 0;
    fc.assert(
      fc.property(huge, ({ doc, payments }) => {
        // Here the generator does reach past the bound on purpose; the rules
        // decide which cases count: the document schema, each payment's
        // schema, and the bound on paid and balance that recording a payment
        // checks.
        if (!DocumentSchema.safeParse(doc).success) return;
        if (!payments.every((p) => PaymentSchema.safeParse(p).success)) return;
        if (amountBoundProblem(doc, payments) !== undefined) return;
        accepted++;
        const t = computeTotals(doc, payments);
        expect(big(t.subtotal)).toBe(sumBig(t.lines.map((l) => l.amount)));
        expect(big(t.total)).toBe(big(t.subtotal) - big(t.discountAmount) + big(t.taxAmount));
        expect(big(t.balanceDue)).toBe(big(t.total) - big(t.paid));
        if (t.lines.some((l) => l.discountShare !== 0)) {
          expect(sumBig(t.lines.map((l) => l.discountShare))).toBe(big(t.discountAmount));
        }
        const totals = [t.subtotal, t.discountAmount, t.taxAmount, t.total, t.paid, t.balanceDue];
        for (const a of totals) {
          expect(Number.isSafeInteger(a)).toBe(true);
        }
      }),
      { numRuns: 1000 },
    );
    expect(accepted).toBeGreaterThan(100);
  });

  it("allocates a discount of 10^15 − 1 over weights near 10^15 to the unit", () => {
    // Each share is D × w / 10^15 ≈ 3 × 10^29 before the division. Expected
    // shares computed independently (Python integers, and dinero.js's bigint
    // allocate): truncation leaves 2 over, to the largest line then the first.
    const doc = toDocument({
      lines: [
        { quantity: "1", unitPrice: 333_333_333_333_333, rate: "0" },
        { quantity: "1", unitPrice: 333_333_333_333_333, rate: "0" },
        { quantity: "1", unitPrice: 333_333_333_333_334, rate: "0" },
      ],
      discount: { kind: "fixed", amount: MAX_AMOUNT - 1 },
      currency: "USD",
    });
    assertValid({ doc, payments: [] });
    const t = computeTotals(doc, []);
    expect(t.lines.map((l) => l.discountShare)).toEqual([
      333_333_333_333_333, 333_333_333_333_332, 333_333_333_333_334,
    ]);
    expect(t.subtotal).toBe(MAX_AMOUNT);
    expect(t.total).toBe(1);
  });
});

describe("against v2", () => {
  // Wherever v2 can express a document and its float arithmetic is still
  // exact, v3 must give the same totals: the rules did not change, only the
  // arithmetic. Bounds keep v2 exact (every product under 2^53): unit prices
  // within ±10^4, quantities up to 1000 with 3 decimals, rates with 2, at most
  // 8 lines. MGA and MRU are left out: v2 counts their minor units in fifths.
  const v2Currency = fc.constantFrom(...CURRENCY_CODES.filter((c) => c !== "MGA" && c !== "MRU"));
  const v2Rate = fc.oneof(fc.constant("0"), decimalUpTo(100, 2));
  const v2Line = fc.record({
    quantity: decimalUpTo(1000, 3),
    unitPrice: fc.integer({ min: -10_000, max: 10_000 }),
    rate: v2Rate,
  });
  const v2Discount: fc.Arbitrary<Discount | undefined> = fc.option(
    fc.oneof(
      v2Rate.map((r): Discount => ({ kind: "percent", rate: r })),
      fc.integer({ min: 0, max: 100_000_000 }).map(fixed),
    ),
    { nil: undefined },
  );
  const comparable = fc
    .record({
      lines: fc.array(v2Line, { maxLength: 8 }),
      discount: v2Discount,
      payments,
      currency: v2Currency,
    })
    .map(toCase);

  it("gives the same totals as v2's computeTotals", () => {
    fc.assert(
      fc.property(comparable, ({ doc, payments }) => {
        assertValid({ doc, payments });
        const v3 = computeTotals(doc, payments);
        const items: LineItem[] = doc.lines.map((l) => ({
          id: l.id,
          title: l.title,
          qty: Number(l.quantity),
          unitPrice: l.unitPrice,
          taxPct: Number(l.tax.rate),
          annexRefs: [],
        }));
        const discountV2: DiscountV2 | undefined =
          doc.discount === undefined
            ? undefined
            : doc.discount.kind === "percent"
              ? { kind: "pct", value: Number(doc.discount.rate) }
              : { kind: "fixed", value: doc.discount.amount };
        const v2 = computeTotalsV2({
          items,
          currency: doc.currency,
          paid: v3.paid,
          ...(discountV2 !== undefined ? { discount: discountV2 } : {}),
        });
        // v2 can return -0 (a 0% discount on a negative subtotal, multiplied
        // in floats); v3 computes in bigint, which has no -0. They are equal
        // numbers (`-0 === 0`) and v2's formatter prints no sign for -0, so
        // the comparison treats them as one.
        const unsigned = (n: number) => (n === 0 ? 0 : n);
        expect({
          subtotal: v3.subtotal,
          discountAmt: v3.discountAmount,
          taxAmt: v3.taxAmount,
          hasTax: v3.hasTax,
          total: v3.total,
          paid: v3.paid,
          balanceDue: v3.balanceDue,
        }).toEqual({
          ...v2,
          subtotal: unsigned(v2.subtotal),
          discountAmt: unsigned(v2.discountAmt),
          taxAmt: unsigned(v2.taxAmt),
          total: unsigned(v2.total),
          paid: unsigned(v2.paid),
          balanceDue: unsigned(v2.balanceDue),
        });
      }),
      { numRuns: 1000 },
    );
  });
});
