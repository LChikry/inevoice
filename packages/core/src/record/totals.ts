import { z } from "zod";
import { pow10, toScaled, type Decimal } from "./decimal";
import type { Discount } from "./line";
import { AmountSchema, MAX_AMOUNT, type Id, type Money } from "./scalars";

/**
 * A document's totals, by the rules every version of the app keeps:
 *
 * - `lineAmount = quantity × unitPrice` (tax-exclusive), rounded half-up to
 *   the minor unit. `subtotal = Σ lineAmount`.
 * - A discount — a percentage of the subtotal (rounded half-up) or a fixed
 *   amount — is **prorated across positive lines only**: a credit line keeps
 *   its own amount as its tax base. Each share is truncated, then the units
 *   left over go one at a time to the lines with the largest amounts, ties in
 *   line order, so the shares sum exactly to the discount. That is dinero.js's
 *   `allocate`, which v2 uses — not largest remainder: 99 over [2, 2, 96]
 *   gives [2, 1, 96], not [2, 2, 95]. Nothing is prorated when the subtotal is
 *   not positive or no line is.
 * - `tax = Σ round((lineAmount − share) × rate / 100)`, rounded per line.
 * - `total = subtotal − discount + tax`; `paid = Σ` the live (not deleted)
 *   payments recorded against the document; `balanceDue = total − paid`. A discount larger
 *   than the subtotal yields a negative total, not a clamp.
 *
 * "Half-up" is toward +∞, as in v2: 2.5 → 3, −2.5 → −2.
 *
 * **Exact.** Everything is integer arithmetic in bigint: amounts are minor
 * units, quantities and rates are read as scaled integers (`toScaled`), and the
 * only divisions are the rounding ones. No binary floating point touches a
 * money path, and no intermediate can overflow. The currency plays no part:
 * amounts are in minor units already, and rounding is to the minor unit
 * whatever the exponent.
 *
 * **Never throws on plain data** — any value JSON, structuredClone or
 * IndexedDB can carry, of any shape — since it runs on every render. Input
 * the schema refuses still produces numbers (a non-decimal quantity reads as
 * 0). A revoked proxy or a throwing getter is not data and is not guarded:
 * reading one throws by the rules of the language.
 */

export interface TotalsInput {
  /** The document's id: only payments recorded against it are counted. */
  id: Id;
  lines: ReadonlyArray<{ quantity: Decimal; unitPrice: Money; tax: { rate: Decimal } }>;
  discount?: Discount | undefined;
}

/**
 * Payments, as `Payment` records (the document id, the amount and the
 * tombstone are read). Payments are not part of the document: they arrive
 * after it is issued, when it is frozen. Only the live payments whose
 * `documentId` is the document's are summed, so a caller passing a wider
 * list — every payment of a client — cannot count another document's money.
 */
export type PaymentsInput = ReadonlyArray<{
  documentId: Id;
  amount: Money;
  deletedAt?: string | undefined;
}>;

export interface LineTotals {
  /** quantity × unit price, rounded: the Amount column, EN 16931 BT-131. */
  amount: Money;
  /** This line's part of the document discount. */
  discountShare: Money;
  /** amount − discountShare: what the line's rate applies to. */
  taxBase: Money;
  tax: Money;
}

export interface DocumentTotals {
  /** One per line, in line order. */
  lines: LineTotals[];
  subtotal: Money;
  discountAmount: Money;
  taxAmount: Money;
  /** Whether any line has a non-zero rate. While none has, the Tax column and line are hidden. */
  hasTax: boolean;
  total: Money;
  paid: Money;
  balanceDue: Money;
}

/**
 * Totals as data — what an issued record freezes. Each amount is an exact
 * integer within the amount bound; whether they are *this document's* totals
 * is checked where they are frozen.
 */
export const DocumentTotalsSchema = z.strictObject({
  lines: z.array(
    z.strictObject({
      amount: AmountSchema,
      discountShare: AmountSchema,
      taxBase: AmountSchema,
      tax: AmountSchema,
    }),
  ),
  subtotal: AmountSchema,
  discountAmount: AmountSchema,
  taxAmount: AmountSchema,
  hasTax: z.boolean(),
  total: AmountSchema,
  paid: AmountSchema,
  balanceDue: AmountSchema,
});

/** The document's totals, with `paid` summed from `payments`. */
export function computeTotals(input: TotalsInput, payments: PaymentsInput): DocumentTotals {
  const t = exactTotals(input, payments);
  return {
    lines: t.lines.map((l) => ({
      amount: Number(l.amount),
      discountShare: Number(l.discountShare),
      taxBase: Number(l.taxBase),
      tax: Number(l.tax),
    })),
    subtotal: Number(t.subtotal),
    discountAmount: Number(t.discountAmount),
    taxAmount: Number(t.taxAmount),
    hasTax: t.hasTax,
    total: Number(t.total),
    paid: Number(t.paid),
    balanceDue: Number(t.balanceDue),
  };
}

/**
 * Whether the Tax column and the Tax line are shown: when some line has a
 * rate, or when the document forces them on. One function for every render
 * path, so the page and the PDF cannot disagree about it.
 */
export function showsTax(
  document: { showTax?: true },
  totals: Pick<DocumentTotals, "hasTax">,
): boolean {
  return field(document, "showTax") === true || field(totals, "hasTax") === true;
}

/** One line's amount: quantity × unit price, rounded half-up to the minor unit. */
export function lineAmount(line: { quantity: Decimal; unitPrice: Money }): Money {
  return Number(exactLineAmount(line));
}

/**
 * Where an amount computed for this document and these payments passes
 * `MAX_AMOUNT`, or `undefined` when none does: within the bound, every number
 * `computeTotals` returns is exact. The document schema checks the document
 * with no payments; whatever records a payment checks it with all of them.
 */
export function amountBoundProblem(
  input: TotalsInput,
  payments: PaymentsInput,
): { path: Array<string | number>; message: string } | undefined {
  const t = exactTotals(input, payments);
  const max = BigInt(MAX_AMOUNT);
  const over = (v: bigint) => v > max || v < -max;
  const tooLarge = (what: string) => `${what} is beyond ±${MAX_AMOUNT} minor units`;
  for (const [i, l] of t.lines.entries()) {
    if (over(l.amount)) return { path: ["lines", i], message: tooLarge("The line's amount") };
    if (over(l.discountShare) || over(l.taxBase) || over(l.tax)) {
      return { path: ["lines", i], message: tooLarge("The line's discount share or tax") };
    }
  }
  const document: Array<[bigint, string, string]> = [
    [t.subtotal, "lines", "The subtotal"],
    [t.discountAmount, "discount", "The discount"],
    [t.taxAmount, "lines", "The tax"],
    [t.total, "lines", "The total"],
    [t.paid, "payments", "The amount paid"],
    [t.balanceDue, "payments", "The balance due"],
  ];
  for (const [value, field, what] of document) {
    if (over(value)) return { path: [field], message: tooLarge(what) };
  }
  return undefined;
}

interface ExactLine {
  amount: bigint;
  discountShare: bigint;
  taxBase: bigint;
  tax: bigint;
}

function exactTotals(input: TotalsInput, payments: PaymentsInput) {
  // Read defensively: whatever the caller passes, a missing or mistyped part
  // reads as nothing. `Array.from` visits the holes of a sparse array, which
  // `map` would leave as holes.
  const given = field(input, "lines");
  const lines = Array.isArray(given) ? Array.from(given, (l): unknown => l) : [];
  const discount = field(input, "discount");
  const amounts = lines.map(exactLineAmount);
  const subtotal = sum(amounts);

  let discountAmount = 0n;
  const kind = field(discount, "kind");
  if (kind === "percent") discountAmount = percentOf(subtotal, field(discount, "rate"));
  else if (kind === "fixed") discountAmount = integer(field(discount, "amount"));

  // Prorate over positive lines only. A credit line gets no share and keeps
  // its own amount as its tax base; with no positive subtotal, or no positive
  // line, there is nothing to prorate over.
  const weights = amounts.map((a) => (a > 0n ? a : 0n));
  const prorate = subtotal > 0n && discountAmount !== 0n && weights.some((w) => w > 0n);
  const shares = prorate ? allocate(discountAmount, weights) : amounts.map(() => 0n);

  const exactLines: ExactLine[] = lines.map((line, i) => {
    const amount = amounts[i]!;
    const discountShare = shares[i]!;
    const taxBase = amount - discountShare;
    return { amount, discountShare, taxBase, tax: percentOf(taxBase, rateOf(line)) };
  });

  const taxAmount = sum(exactLines.map((l) => l.tax));
  const total = subtotal - discountAmount + taxAmount;
  const paymentList = Array.isArray(payments) ? Array.from(payments, (p): unknown => p) : [];
  const id = field(input, "id");
  const live = paymentList.filter((p) => {
    if (!isObject(p) || typeof id !== "string") return false;
    return p["documentId"] === id && p["deletedAt"] === undefined;
  });
  const paid = sum(live.map((p) => integer(field(p, "amount"))));
  return {
    lines: exactLines,
    subtotal,
    discountAmount,
    taxAmount,
    hasTax: lines.some((l) => toScaled(rateOf(l)).units !== 0n),
    total,
    paid,
    balanceDue: total - paid,
  };
}

function exactLineAmount(line: unknown): bigint {
  const q = toScaled(field(line, "quantity") as Decimal);
  return roundHalfUp(integer(field(line, "unitPrice")) * q.units, pow10(q.scale));
}

function rateOf(line: unknown): Decimal {
  return field(field(line, "tax"), "rate") as Decimal;
}

/** amount × rate / 100, rounded half-up to the minor unit. */
function percentOf(amount: bigint, rate: unknown): bigint {
  const r = toScaled(rate as Decimal);
  if (r.units === 0n) return 0n;
  return roundHalfUp(amount * r.units, pow10(r.scale + 2));
}

/**
 * Split `total` into integer shares proportional to `weights` (all ≥ 0, at
 * least one > 0) that sum to it exactly: each share is truncated, then the
 * units left over go one at a time to the largest weights, ties in order.
 * The same result, share for share, as dinero.js's `allocate`, which v2 uses.
 */
function allocate(total: bigint, weights: readonly bigint[]): bigint[] {
  const weightSum = sum(weights);
  const shares = weights.map((w) => (total * w) / weightSum); // bigint division truncates
  let remainder = total - sum(shares);
  const step = remainder > 0n ? 1n : -1n;
  const order = weights
    .map((w, i) => ({ w, i }))
    .filter(({ w }) => w > 0n)
    .sort((a, b) => (a.w === b.w ? a.i - b.i : a.w > b.w ? -1 : 1))
    .map(({ i }) => i);
  // Each truncation loses less than one unit, so one pass over the weighted
  // lines always places the remainder.
  for (let k = 0; remainder !== 0n; k++) {
    const i = order[k % order.length]!;
    shares[i] = shares[i]! + step;
    remainder -= step;
  }
  return shares;
}

/** n / d rounded to the nearest integer, halves toward +∞. `d` > 0. */
function roundHalfUp(n: bigint, d: bigint): bigint {
  return floorDiv(2n * n + d, 2n * d);
}

function floorDiv(n: bigint, d: bigint): bigint {
  const q = n / d;
  return n % d !== 0n && n < 0n ? q - 1n : q;
}

function sum(values: readonly bigint[]): bigint {
  let s = 0n;
  for (const v of values) s += v;
  return s;
}

/**
 * A money number as a bigint. Schema-valid amounts are safe integers; anything
 * else (a fraction, NaN, Infinity that slipped past) is truncated or read as 0
 * rather than thrown on.
 */
function integer(n: unknown): bigint {
  return typeof n === "number" && Number.isFinite(n) ? BigInt(Math.trunc(n)) : 0n;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** `value[key]` when `value` is an object, else `undefined`. */
function field(value: unknown, key: string): unknown {
  return isObject(value) ? value[key] : undefined;
}
