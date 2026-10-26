import { z } from "zod";

/**
 * ISO 4217 currencies and their minor-unit exponents, from the ISO 4217
 * maintenance agency's list one (SIX, published 2026-09-17): every currency
 * with a numeric minor unit. Funds codes that are currencies (BOV, CLF, USN…)
 * are in; precious metals, bond units, SDRs and the test and "no currency"
 * codes (XAU, XBA, XDR, XTS, XXX…), whose minor unit is "N.A.", are not —
 * nobody invoices in them.
 *
 * A closed union rather than "three upper-case letters": an unknown code has
 * no exponent, and the exponent is how minor units become a printed amount.
 * The set equals the one the v2 model accepts (dinero.js's table), so no v2
 * export carries a currency v3 refuses.
 *
 * Two deliberate differences from dinero.js, which v2 uses:
 * - **MGA and MRU have exponent 2**, as ISO lists them. dinero.js models their
 *   real one-fifth subdivisions (base 5, exponent 1); nothing is priced in
 *   fifths of an ariary, and the v3 arithmetic is decimal throughout. A v2
 *   amount in either currency counts fifths, so importing one multiplies it
 *   by 20.
 * - **BGN is kept** although ISO withdrew it on 1 January 2026, when Bulgaria
 *   adopted the euro: invoices issued in leva before then remain records.
 */
export const CURRENCY_EXPONENTS = {
  AED: 2, AFN: 2, ALL: 2, AMD: 2, AOA: 2, ARS: 2, AUD: 2, AWG: 2,
  AZN: 2, BAM: 2, BBD: 2, BDT: 2, BGN: 2, BHD: 3, BIF: 0, BMD: 2,
  BND: 2, BOB: 2, BOV: 2, BRL: 2, BSD: 2, BTN: 2, BWP: 2, BYN: 2,
  BZD: 2, CAD: 2, CDF: 2, CHE: 2, CHF: 2, CHW: 2, CLF: 4, CLP: 0,
  CNY: 2, COP: 2, COU: 2, CRC: 2, CUP: 2, CVE: 2, CZK: 2, DJF: 0,
  DKK: 2, DOP: 2, DZD: 2, EGP: 2, ERN: 2, ETB: 2, EUR: 2, FJD: 2,
  FKP: 2, GBP: 2, GEL: 2, GHS: 2, GIP: 2, GMD: 2, GNF: 0, GTQ: 2,
  GYD: 2, HKD: 2, HNL: 2, HTG: 2, HUF: 2, IDR: 2, ILS: 2, INR: 2,
  IQD: 3, IRR: 2, ISK: 0, JMD: 2, JOD: 3, JPY: 0, KES: 2, KGS: 2,
  KHR: 2, KMF: 0, KPW: 2, KRW: 0, KWD: 3, KYD: 2, KZT: 2, LAK: 2,
  LBP: 2, LKR: 2, LRD: 2, LSL: 2, LYD: 3, MAD: 2, MDL: 2, MGA: 2,
  MKD: 2, MMK: 2, MNT: 2, MOP: 2, MRU: 2, MUR: 2, MVR: 2, MWK: 2,
  MXN: 2, MXV: 2, MYR: 2, MZN: 2, NAD: 2, NGN: 2, NIO: 2, NOK: 2,
  NPR: 2, NZD: 2, OMR: 3, PAB: 2, PEN: 2, PGK: 2, PHP: 2, PKR: 2,
  PLN: 2, PYG: 0, QAR: 2, RON: 2, RSD: 2, RUB: 2, RWF: 0, SAR: 2,
  SBD: 2, SCR: 2, SDG: 2, SEK: 2, SGD: 2, SHP: 2, SLE: 2, SOS: 2,
  SRD: 2, SSP: 2, STN: 2, SVC: 2, SYP: 2, SZL: 2, THB: 2, TJS: 2,
  TMT: 2, TND: 3, TOP: 2, TRY: 2, TTD: 2, TWD: 2, TZS: 2, UAH: 2,
  UGX: 0, USD: 2, USN: 2, UYI: 0, UYU: 2, UYW: 4, UZS: 2, VED: 2,
  VES: 2, VND: 0, VUV: 0, WST: 2, XAD: 2, XAF: 0, XCD: 2, XCG: 2,
  XOF: 0, XPF: 0, YER: 2, ZAR: 2, ZMW: 2, ZWG: 2,
} as const;

export type CurrencyCode = keyof typeof CURRENCY_EXPONENTS;

export const CURRENCY_CODES = Object.keys(CURRENCY_EXPONENTS).sort() as [
  CurrencyCode,
  ...CurrencyCode[],
];

export const CurrencyCodeSchema = z.enum(CURRENCY_CODES, {
  error: (issue) => `Unknown currency code: ${String(issue.input)}`,
});

/**
 * How many decimals the currency's minor unit has: USD 2, JPY 0, BHD 3 — or
 * `undefined` for a code that is not one (input the type forbids), so the
 * compiler makes the first formatter decide what to show.
 *
 * Not `NaN`: a NaN exponent misbehaves wherever it goes next — `pow10` and
 * `toFixed` read it as 0, `padStart` ignores it, and `Intl.NumberFormat`
 * throws a `RangeError` on it, on the render path.
 */
export function currencyExponent(code: CurrencyCode): number | undefined {
  // Checked as a string first: `Object.hasOwn` converts its key, and an
  // object with no prototype cannot be converted.
  if (typeof code !== "string" || !Object.hasOwn(CURRENCY_EXPONENTS, code)) return undefined;
  return CURRENCY_EXPONENTS[code];
}
