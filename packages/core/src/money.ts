import {
  add,
  allocate,
  dinero,
  halfUp,
  multiply,
  subtract,
  toSnapshot,
  transformScale,
  type Dinero,
} from "dinero.js";
import { currencyInfo } from "./currencies";
import type { Discount, LineItem, Money } from "./types";

type D = Dinero<number>;

function hydrate(amount: Money, code: string): D {
  const c = currencyInfo(code);
  return dinero({
    amount,
    currency: { code: c.code, base: c.base, exponent: c.exponent },
  });
}

function toMinor(d: D, exponent: number): Money {
  return toSnapshot(transformScale(d, exponent, halfUp)).amount;
}

/**
 * Exact scaled representation of a decimal number, e.g. 1.5 → {amount: 15, scale: 1}.
 * Goes through the decimal string to avoid binary floating-point noise.
 */
export function toScaled(n: number): { amount: number; scale: number } {
  if (!Number.isFinite(n)) throw new Error(`Not a finite number: ${n}`);
  if (Number.isInteger(n)) return { amount: n, scale: 0 };
  const [, digits = "", frac = ""] = /^-?(\d*)\.?(\d*)$/.exec(n.toFixed(9)) ?? [];
  const trimmed = frac.replace(/0+$/, "");
  const sign = n < 0 ? -1 : 1;
  return {
    amount: sign * Number(`${digits}${trimmed}` || "0"),
    scale: trimmed.length,
  };
}

/** d × n, rounded half-up back to the currency exponent. */
function mulScaled(d: D, n: number, exponent: number): D {
  return transformScale(multiply(d, toScaled(n)), exponent, halfUp);
}

/** d × (pct/100), rounded half-up back to the currency exponent. */
function mulPct(d: D, pct: number, exponent: number): D {
  const s = toScaled(pct);
  return transformScale(
    multiply(d, { amount: s.amount, scale: s.scale + 2 }),
    exponent,
    halfUp,
  );
}

/** qty × unitPrice in minor units (tax-exclusive, shown in the Amount column). */
export function lineAmount(item: Pick<LineItem, "qty" | "unitPrice">, currency: string): Money {
  const { exponent } = currencyInfo(currency);
  return toMinor(mulScaled(hydrate(item.unitPrice, currency), item.qty, exponent), exponent);
}

export interface TotalsInput {
  items: LineItem[];
  discount?: Discount;
  paid?: Money;
  currency: string;
}

export interface InvoiceTotals {
  subtotal: Money;
  discountAmt: Money;
  taxAmt: Money;
  /** False when no row has a tax rate — the Tax column/line are hidden. */
  hasTax: boolean;
  total: Money;
  paid: Money;
  balanceDue: Money;
}

/**
 * Whether the Tax column and line are shown: when any row has a rate, or when
 * the user forced it on.
 *
 * Lives here rather than in each render path because both must agree — the
 * editor showing a Tax column the exported PDF omits is exactly the drift
 * that two render paths invite.
 */
export function showTaxColumn(
  invoice: { showTax?: boolean },
  totals: Pick<InvoiceTotals, "hasTax">,
): boolean {
  return invoice.showTax === true || totals.hasTax;
}

export function computeTotals({ items, discount, paid, currency }: TotalsInput): InvoiceTotals {
  const { exponent } = currencyInfo(currency);
  const zero = hydrate(0, currency);

  const lineAmounts = items.map((it) =>
    hydrate(lineAmount(it, currency), currency),
  );
  const subtotal = lineAmounts.reduce((acc, d) => add(acc, d), zero);

  let discountD = zero;
  if (discount) {
    discountD =
      discount.kind === "pct"
        ? mulPct(subtotal, discount.value, exponent)
        : hydrate(discount.value, currency);
  }

  // Prorate the discount across lines so per-line taxable bases sum exactly.
  //
  // Negative (credit) lines are supported, but `allocate` rejects negative
  // ratios — and an all-zero ratio set — by throwing. So the ratios clamp to 0,
  // which spreads the discount over the positive lines only; credit lines get a
  // zero share and keep their own amount as their tax base. When nothing is
  // left to prorate over, skip allocation entirely. computeTotals must never
  // throw, whatever the caller passes.
  const subtotalMinor = toMinor(subtotal, exponent);
  const ratios = lineAmounts.map((d) => Math.max(0, toSnapshot(d).amount));
  const canAllocate =
    subtotalMinor > 0 &&
    toSnapshot(discountD).amount !== 0 &&
    ratios.some((r) => r > 0);
  const prorated = canAllocate ? allocate(discountD, ratios) : lineAmounts.map(() => zero);

  const taxD = items.reduce((acc, it, i) => {
    if (it.taxPct === 0) return acc;
    const base = subtract(lineAmounts[i]!, prorated[i]!);
    return add(acc, mulPct(base, it.taxPct, exponent));
  }, zero);

  const totalD = add(subtract(subtotal, discountD), taxD);
  const paidMinor = paid ?? 0;
  const balanceD = subtract(totalD, hydrate(paidMinor, currency));

  return {
    subtotal: subtotalMinor,
    discountAmt: toMinor(discountD, exponent),
    taxAmt: toMinor(taxD, exponent),
    hasTax: items.some((it) => it.taxPct !== 0),
    total: toMinor(totalD, exponent),
    paid: paidMinor,
    balanceDue: toMinor(balanceD, exponent),
  };
}

/**
 * Format minor units for display, English digit grouping regardless of
 * invoice language (locked decision). Symbol placement per en-US, e.g.
 * "$1,234.56", "MAD 1,234.56", "¥1,235".
 */
export function formatMoney(amount: Money, currency: string): string {
  return format(amount, currency, { style: "currency", currency });
}

/**
 * The same number without the currency symbol, for a column whose currency is
 * already established elsewhere (the Amount column's own total, say).
 *
 * Formatting properly and omitting the symbol is not the same as stripping a
 * leading symbol off `formatMoney`: plenty of locales put the symbol after the
 * number, so the old `.replace(/^[^\d-]+/, "")` silently left it in place.
 */
export function formatMoneyPlain(amount: Money, currency: string): string {
  return format(amount, currency, {});
}

function format(amount: Money, currency: string, options: Intl.NumberFormatOptions): string {
  const { exponent } = currencyInfo(currency);
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount).toString().padStart(exponent + 1, "0");
  const int = exponent === 0 ? abs : abs.slice(0, -exponent);
  const frac = exponent === 0 ? "" : `.${abs.slice(-exponent)}`;
  return new Intl.NumberFormat("en-US", {
    ...options,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
    // The string form is deliberate: ES2023 Intl accepts a decimal string for
    // arbitrary precision, which is what keeps large minor-unit amounts exact.
    // The cast is TS's types lagging the spec, not a workaround.
  }).format(`${sign}${int}${frac}` as unknown as number);
}
