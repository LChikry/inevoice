import { z } from "zod";

/**
 * Exact decimals — quantities, tax rates, percentages — as **canonical decimal
 * strings**: `"1.5"`, `"0.25"`, `"8.875"`.
 *
 * A string because the value has to cross JSON (exports), IndexedDB and SQLite
 * untouched, and a JS number cannot hold `0.1` exactly. Canonical — no leading
 * zeros, no trailing fractional zeros, no sign on zero, no exponent, `.` as the
 * separator — so that each number has exactly one spelling: two equal
 * quantities are equal strings, which is what a patch, a sort or a sync merge
 * compares. How many decimals the user typed ("1.50") is a display choice and
 * is not stored.
 *
 * Arithmetic never happens on the string: `toScaled` reads it as an integer
 * count of units at a decimal scale (`"1.5"` → 15 × 10⁻¹, as a bigint), and
 * every computation is exact integer arithmetic from there.
 *
 * Rejected: `{ value, scale }` objects — two fields a patch could change one at
 * a time (replace `value` alone and 1.5 silently becomes 15), and `1.5` has
 * several of them; a fixed scale in one integer (millionths) — `1500000` reads
 * as one and a half million to anyone looking at an export, and a v2 quantity
 * `2` imported by mistake would pass as two millionths instead of failing.
 */
export type Decimal = string;

interface Shape {
  /** Most digits before the point. */
  integerDigits: number;
  /** Most digits after the point. */
  fractionDigits: number;
  signed: boolean;
}

function canonicalPattern({ integerDigits, fractionDigits, signed }: Shape): RegExp {
  const int = `(0|[1-9][0-9]{0,${integerDigits - 1}})`;
  // The last fractional digit is non-zero: "1.50" has the spelling "1.5".
  const frac = fractionDigits > 0 ? `(\\.[0-9]{0,${fractionDigits - 1}}[1-9])?` : "";
  return new RegExp(`^${signed ? "-?" : ""}${int}${frac}$`);
}

function decimalSchema(shape: Shape, what: string) {
  const pattern = canonicalPattern(shape);
  return z
    .string()
    .regex(pattern, {
      error:
        `${what} must be a decimal like "1.5": digits and "." only, ` +
        `at most ${shape.integerDigits} digits before the point and ` +
        `${shape.fractionDigits} after, no leading or trailing zeros`,
    })
    .refine((s) => s !== "-0", { error: `${what} must not be negative zero` });
}

/**
 * A line's quantity (EN 16931 BT-129): 0 to 999,999,999.999999.
 *
 * Never negative — a credit line is a negative **unit price**, the rule today's
 * app keeps and the totals are written for. Six decimals cover kilograms to the
 * gram and hours to the second with room to spare.
 */
export const QuantitySchema = decimalSchema(
  { integerDigits: 9, fractionDigits: 6, signed: false },
  "Quantity",
);

/**
 * A percentage from 0 to 100 with up to four decimals: tax rates (5.5, 8.1,
 * New York's 8.875, US combined rates such as 6.9375) and percentage discounts.
 */
export const PercentSchema = decimalSchema(
  { integerDigits: 3, fractionDigits: 4, signed: false },
  "Percentage",
).refine((s) => scaledAtMost(toScaled(s), 100n), {
  error: "Percentage must be between 0 and 100",
});

/** A signed decimal for a custom number or percentage column (growth −5%, say). */
export const SignedDecimalSchema = decimalSchema(
  { integerDigits: 15, fractionDigits: 6, signed: true },
  "Number",
);

/** `units × 10^-scale`, exactly. */
export interface Scaled {
  units: bigint;
  scale: number;
}

const ANY_CANONICAL = canonicalPattern({ integerDigits: 64, fractionDigits: 64, signed: true });
const ZERO: Scaled = { units: 0n, scale: 0 };

/**
 * Read a decimal string as an exact scaled integer: `"-2.25"` → `{ units: -225n,
 * scale: 2 }`.
 *
 * Anything that is not a canonical decimal — a number, `null`, `"1e3"` — reads
 * as zero instead of throwing.
 * The schemas never let one through; this is for the caller holding a
 * mistyped value outside them, on a path — the totals, on every render — that
 * must not throw.
 */
export function toScaled(s: Decimal): Scaled {
  if (typeof s !== "string" || !ANY_CANONICAL.test(s)) return ZERO;
  const point = s.indexOf(".");
  if (point < 0) return { units: BigInt(s), scale: 0 };
  return { units: BigInt(s.slice(0, point) + s.slice(point + 1)), scale: s.length - point - 1 };
}

// No decimal a record can hold has more than 64 fractional digits (the most
// `toScaled` reads), so a larger exponent is not one this code is asked for.
const MAX_EXPONENT = 128;

/**
 * 10^n as a bigint, for a scale `n` from 0 up — an arithmetic helper of the
 * totals, kept out of the `@invoice-maker/core/v3` entry: every caller passes
 * a scale `toScaled` produced, a whole number from 0 to 64. It never throws:
 * an exponent outside 0–128 is clamped into that range (negative and NaN read
 * as 0), which would scale wrongly, so it is not for exponents from elsewhere.
 */
export function pow10(n: number): bigint {
  const e = Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), 0), MAX_EXPONENT) : 0;
  return 10n ** BigInt(e);
}

function scaledAtMost(x: Scaled, bound: bigint): boolean {
  return x.units <= bound * pow10(x.scale);
}
