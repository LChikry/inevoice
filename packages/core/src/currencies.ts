import * as dineroExports from "dinero.js";
import type { DineroCurrency } from "dinero.js";

export interface CurrencyInfo {
  code: string;
  base: number;
  exponent: number;
}

function isCurrency(value: unknown): value is DineroCurrency<number> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as DineroCurrency<number>).code === "string" &&
    typeof (value as DineroCurrency<number>).exponent === "number"
  );
}

/** Full ISO 4217 table, sourced from dinero.js's bundled currency objects. */
export const CURRENCIES: readonly CurrencyInfo[] = (
  Object.values(dineroExports) as unknown[]
)
  .filter(isCurrency)
  .map((c) => ({ code: c.code, base: c.base as number, exponent: c.exponent }))
  .sort((a, b) => a.code.localeCompare(b.code));

export const PINNED_CURRENCIES = ["USD", "MAD", "EUR"] as const;

const byCode = new Map(CURRENCIES.map((c) => [c.code, c]));

export function currencyInfo(code: string): CurrencyInfo {
  const info = byCode.get(code);
  if (!info) throw new Error(`Unknown currency code: ${code}`);
  return info;
}

/**
 * Whether `currencyInfo` will resolve this code. Import validation checks it up
 * front: an unknown code reaches `computeTotals` on the editor's render path,
 * where the throw would white-screen the app.
 */
export function isKnownCurrency(code: string): boolean {
  return byCode.has(code);
}

const displayNames =
  typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["en"], { type: "currency" })
    : undefined;

/** English display name for the searchable dropdown; falls back to the code. */
export function currencyDisplayName(code: string): string {
  const name = displayNames?.of(code);
  return name && name !== code ? name : code;
}
