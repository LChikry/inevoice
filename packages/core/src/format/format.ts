import { currencyExponent, type CurrencyCode } from "../record/currency";
import { toScaled, type Decimal } from "../record/decimal";
import type { IsoDate, Language, Money } from "../record/scalars";
import type { TermsPreset } from "../record/terms";
import type { UnitCode } from "../record/units";

/**
 * How v3 values read on a page and in a form, by the rules in `CONTEXT.md`:
 * spelled month in international order (`17 April 2026` / `17 avril 2026`),
 * month names in the document's language, digit grouping English-style.
 * Every function is total: a value that is not what its type says prints as
 * something rather than throwing, because these run on every render.
 */

/** The exponent of `currency`, or 2 for something that is not a currency code. */
function exponentOf(currency: unknown): number {
  return currencyExponent(currency as CurrencyCode) ?? 2;
}

/**
 * Minor units as a decimal string with the currency's digits, English-style
 * grouping: `123456` EUR → `1,234.56`. Exact for every amount within the
 * bound (decision 16) — never through a float division.
 */
export function formatAmount(amount: Money, currency: CurrencyCode): string {
  const e = exponentOf(currency);
  const n = typeof amount === "number" && Number.isFinite(amount) ? Math.trunc(amount) : 0;
  // U+2212, the minus sign, as print sets it; parsing takes it and "-" alike.
  const sign = n < 0 ? "\u2212" : "";
  const digits = Math.abs(n).toString().padStart(e + 1, "0");
  const int = e === 0 ? digits : digits.slice(0, -e);
  const frac = e === 0 ? "" : `.${digits.slice(-e)}`;
  return `${sign}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${frac}`;
}

/** The amount with its currency: `€1,234.56`, `MAD 1,234.56`, `-$5.00`. */
export function formatMoney(amount: Money, currency: CurrencyCode): string {
  const plain = formatAmount(amount, currency);
  const negative = plain.startsWith("\u2212");
  const abs = negative ? plain.slice(1) : plain;
  const code = typeof currency === "string" ? currency : "";
  const symbol = Object.hasOwn(SYMBOLS, code) ? SYMBOLS[code] : undefined;
  const body = symbol ? `${symbol}${abs}` : `${code} ${abs}`;
  return negative ? `\u2212${body}` : body;
}

// Only symbols nobody misreads; every other currency prints its code.
const SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", INR: "₹" };

/**
 * What a user typed as an amount, in minor units — or `undefined` while it is
 * not one yet ("12.", "-", "1.234" in a 2-digit currency). Accepts English
 * grouping (`1,234.56`), spaces, and a lone decimal comma (`12,5`); never
 * rounds: more decimals than the currency has is not an amount.
 */
export function parseAmount(text: string, currency: CurrencyCode): Money | undefined {
  if (typeof text !== "string") return undefined;
  let s = text.replace(/[\s\u00a0\u202f]/g, "").replace(/\u2212/g, "-").replace(/^[^\d.,-]+/, "");
  const e = exponentOf(currency);
  const commas = (s.match(/,/g) ?? []).length;
  if (!s.includes(".") && commas === 1 && /,\d{1,3}$/.test(s) && !/,\d{3}$/.test(s)) {
    s = s.replace(",", "."); // 12,5 → 12.5 (but 1,234 stays a thousand)
  }
  s = s.replace(/,(?=\d{3}(\D|$))/g, "");
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(s);
  if (!m) return undefined;
  const frac = m[3] ?? "";
  if (frac.length > e || (m[3] !== undefined && frac.length === 0)) return undefined;
  const minor = BigInt(m[2]! + frac.padEnd(e, "0"));
  const value = Number(m[1] ? -minor : minor);
  return Number.isSafeInteger(value) && Math.abs(value) <= 10 ** 15 ? value : undefined;
}

/** An exact decimal as typed for display: `"1.5"` → `1.5`, `"1500"` → `1,500`. */
export function formatDecimal(value: Decimal): string {
  const { units, scale } = toScaled(value);
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(scale + 1, "0");
  const int = scale === 0 ? digits : digits.slice(0, -scale);
  const frac = scale === 0 ? "" : `.${digits.slice(-scale)}`;
  return `${negative ? "\u2212" : ""}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${frac}`;
}

/**
 * What a user typed as a decimal, in canonical form (`"1.50"` → `"1.5"`), or
 * `undefined` while it is not one. Commas group thousands; a lone comma
 * followed by other than three digits is a decimal comma.
 */
export function parseDecimal(text: string, options: { signed?: boolean; maxScale?: number } = {}): Decimal | undefined {
  if (typeof text !== "string") return undefined;
  let s = text.replace(/[\s\u00a0\u202f]/g, "").replace(/\u2212/g, "-");
  const commas = (s.match(/,/g) ?? []).length;
  if (!s.includes(".") && commas === 1 && !/,\d{3}$/.test(s)) s = s.replace(",", ".");
  s = s.replace(/,(?=\d{3}(\D|$))/g, "");
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return undefined;
  if (m[1] && !options.signed) return undefined;
  const frac = (m[3] ?? "").replace(/0+$/, "");
  if (frac.length > (options.maxScale ?? 6)) return undefined;
  const int = m[2]!.replace(/^0+(?=\d)/, "");
  const canonical = `${int}${frac ? `.${frac}` : ""}`;
  return m[1] && canonical !== "0" ? `-${canonical}` : canonical;
}

const MONTHS: Record<Language, readonly string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
};

/**
 * `2026-04-17` → `17 April 2026` / `17 avril 2026`; anything else as it is.
 * `short`: the month in three letters (`17 Apr 2026`, `17 avr. 2026`), for
 * the app's dense lists — never on a page.
 */
export function formatDate(date: IsoDate, language: Language, options: { short?: boolean } = {}): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof date === "string" ? date : "");
  if (!m) return typeof date === "string" ? date : "";
  const month = (language === "fr" ? MONTHS.fr : MONTHS.en)[Number(m[2]) - 1];
  if (!month) return date;
  const shown = !options.short || month.length <= 4 ? month : language === "fr" ? `${month.slice(0, month === "juillet" ? 4 : 3)}.` : month.slice(0, 3);
  return `${Number(m[3])} ${shown} ${m[1]}`;
}

/** The fixed labels a page prints, per language. The app's own UI is English. */
const LABELS_EN = {
  invoice: "Invoice",
  creditNote: "Credit note",
  draft: "Draft",
  billTo: "Bill to",
  from: "From",
  number: "Invoice no.",
  creditNumber: "Credit note no.",
  credits: "Corrects invoice",
  issueDate: "Issue date",
  dueDate: "Due date",
  terms: "Terms",
  item: "Item",
  qty: "Qty",
  unit: "Unit",
  unitPrice: "Unit price",
  taxPct: "Tax %",
  amount: "Amount",
  subtotal: "Subtotal",
  discount: "Discount",
  tax: "Tax",
  total: "Total",
  totalCredited: "Total credited",
  paid: "Paid",
  balanceDue: "Balance due",
  paymentInfo: "Payment information",
  accountHolder: "Account holder",
  bank: "Bank",
  iban: "IBAN",
  bic: "BIC / SWIFT",
  rib: "RIB",
  accountNumber: "Account no.",
  routingCode: "Routing code",
  annexes: "Annexes",
  annex: "Annex",
  notes: "Notes",
  thankYou: "Thank you for your business.",
  page: "Page",
  scanToPay: "Scan to pay by bank transfer",
} as const;

export type LabelKey = keyof typeof LABELS_EN;

const LABELS_FR: Record<LabelKey, string> = {
  invoice: "Facture",
  creditNote: "Avoir",
  draft: "Brouillon",
  billTo: "Facturé à",
  from: "De",
  number: "Facture n°",
  creditNumber: "Avoir n°",
  credits: "Rectifie la facture",
  issueDate: "Date d'émission",
  dueDate: "Date d'échéance",
  terms: "Conditions",
  item: "Désignation",
  qty: "Qté",
  unit: "Unité",
  unitPrice: "Prix unitaire",
  taxPct: "TVA %",
  amount: "Montant",
  subtotal: "Sous-total",
  discount: "Remise",
  tax: "TVA",
  total: "Total",
  totalCredited: "Total crédité",
  paid: "Payé",
  balanceDue: "Solde dû",
  paymentInfo: "Informations de paiement",
  accountHolder: "Titulaire du compte",
  bank: "Banque",
  iban: "IBAN",
  bic: "BIC / SWIFT",
  rib: "RIB",
  accountNumber: "N° de compte",
  routingCode: "Code banque",
  annexes: "Annexes",
  annex: "Annexe",
  notes: "Notes",
  thankYou: "Merci de votre confiance.",
  page: "Page",
  scanToPay: "Scannez pour payer par virement",
};

export function label(language: Language, key: LabelKey): string {
  if (typeof key !== "string" || !Object.hasOwn(LABELS_EN, key)) return "";
  return (language === "fr" ? LABELS_FR : LABELS_EN)[key];
}

const TERMS: Record<Language, Record<TermsPreset, string>> = {
  en: { receipt: "Due on receipt", net15: "Net 15", net30: "Net 30", net45: "Net 45" },
  fr: { receipt: "Payable à réception", net15: "Net 15", net30: "Net 30", net45: "Net 45" },
};

export function termsLabel(language: Language, preset: TermsPreset): string {
  const table = language === "fr" ? TERMS.fr : TERMS.en;
  return typeof preset === "string" && Object.hasOwn(table, preset) ? table[preset] : "";
}

/** An annex's letter from its position: A … Z, then AA, AB … */
export function annexLetter(index: number): string {
  let n = Number.isInteger(index) && index >= 0 ? index : 0;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/**
 * A unit as a page prints it, per language: short and plain (`h`, `jour`).
 * `C62` ("one", a plain count) prints nothing. Every curated unit has both
 * languages (`format.test.ts` holds the list to `UNITS`).
 */
export const UNIT_LABELS: Record<UnitCode, { en: string; fr: string }> = {
  C62: { en: "", fr: "" },
  H87: { en: "pc", fr: "pce" },
  EA: { en: "each", fr: "unité" },
  PR: { en: "pair", fr: "paire" },
  SET: { en: "set", fr: "lot" },
  NAR: { en: "art.", fr: "art." },
  LS: { en: "lump sum", fr: "forfait" },
  E48: { en: "service", fr: "prestation" },
  ACT: { en: "activity", fr: "activité" },
  E51: { en: "job", fr: "travail" },
  E54: { en: "trip", fr: "déplacement" },
  D68: { en: "words", fr: "mots" },
  ZP: { en: "page", fr: "page" },
  SEC: { en: "s", fr: "s" },
  MIN: { en: "min", fr: "min" },
  HUR: { en: "h", fr: "h" },
  LH: { en: "labour h", fr: "h de travail" },
  DAY: { en: "day", fr: "jour" },
  E49: { en: "working day", fr: "jour ouvré" },
  WEE: { en: "week", fr: "semaine" },
  MON: { en: "month", fr: "mois" },
  QAN: { en: "quarter", fr: "trimestre" },
  ANN: { en: "year", fr: "an" },
  GRM: { en: "g", fr: "g" },
  KGM: { en: "kg", fr: "kg" },
  TNE: { en: "t", fr: "t" },
  ONZ: { en: "oz", fr: "oz" },
  LBR: { en: "lb", fr: "lb" },
  MMT: { en: "mm", fr: "mm" },
  CMT: { en: "cm", fr: "cm" },
  MTR: { en: "m", fr: "m" },
  KMT: { en: "km", fr: "km" },
  INH: { en: "in", fr: "po" },
  FOT: { en: "ft", fr: "pi" },
  YRD: { en: "yd", fr: "vg" },
  SMI: { en: "mi", fr: "mi" },
  MTK: { en: "m²", fr: "m²" },
  FTK: { en: "sq ft", fr: "pi²" },
  MLT: { en: "ml", fr: "ml" },
  LTR: { en: "l", fr: "l" },
  MTQ: { en: "m³", fr: "m³" },
  GLL: { en: "gal", fr: "gal" },
  KWH: { en: "kWh", fr: "kWh" },
  E34: { en: "GB", fr: "Go" },
};

export function unitLabel(unit: UnitCode, language: Language): string {
  if (typeof unit !== "string" || !Object.hasOwn(UNIT_LABELS, unit)) return "";
  return UNIT_LABELS[unit][language === "fr" ? "fr" : "en"];
}

/** A country's name in `language` (`FR` → `France` / `France`), or the code itself. */
export function countryName(code: string, language: Language): string {
  if (typeof code !== "string" || !/^[A-Z]{2}$/.test(code)) return "";
  try {
    return new Intl.DisplayNames([language === "fr" ? "fr" : "en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
