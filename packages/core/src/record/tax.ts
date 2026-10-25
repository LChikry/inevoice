import { z } from "zod";
import { toScaled, type Decimal } from "./decimal";

/**
 * VAT category codes: the subset of UNCL5305 that EN 16931 allows on a line
 * (BT-151), with the names Peppol BIS Billing 3.0 gives them (May 2026
 * release; capitalisation evened out).
 *
 * `rate` is the EN 16931 rule tying a line's rate (BT-152) to its category
 * (BR-S-05, BR-Z-05, BR-E-05, BR-AE-05, BR-IC-05, BR-G-05, BR-O-05, BR-AF-05,
 * BR-AG-05; the split-payment rules set none). It is checked when a document
 * is issued under rules that require it (`vatRateProblem`), **not by the
 * document schema**: an editor changes a line's rate and its category one
 * after the other, and a draft must be able to hold the moment in between.
 */
export const VAT_CATEGORIES = {
  S: { name: "Standard rate", rate: "positive" },
  Z: { name: "Zero rated goods", rate: "zero" },
  E: { name: "Exempt from tax", rate: "zero" },
  AE: { name: "VAT reverse charge", rate: "zero" },
  K: { name: "VAT exempt for EEA intra-community supply of goods and services", rate: "zero" },
  G: { name: "Free export item, VAT not charged", rate: "zero" },
  O: { name: "Services outside scope of tax", rate: "none" },
  L: { name: "Canary Islands general indirect tax", rate: "any" },
  M: { name: "Tax for production, services and importation in Ceuta and Melilla", rate: "any" },
  B: { name: "Transferred (VAT), in Italy", rate: "any" },
} as const satisfies Record<string, { name: string; rate: "positive" | "zero" | "none" | "any" }>;

export type VatCategory = keyof typeof VAT_CATEGORIES;

export const VAT_CATEGORY_CODES = Object.keys(VAT_CATEGORIES) as [VatCategory, ...VatCategory[]];

export const VatCategorySchema = z.enum(VAT_CATEGORY_CODES, {
  error: (issue) => `Unknown VAT category code: ${String(issue.input)}`,
});

/**
 * Why a line's rate does not fit its VAT category under EN 16931, or
 * `undefined` when it does. "Not subject to VAT" (`O`) carries no rate in an
 * e-invoice; on the record its rate is held at 0, so 0 is what fits it.
 */
export function vatRateProblem(category: VatCategory, rate: Decimal): string | undefined {
  // Checked before any lookup: `Object.hasOwn` converts its key, and an
  // object with no prototype cannot be converted.
  if (typeof category !== "string" || !Object.hasOwn(VAT_CATEGORIES, category)) {
    return "Not a VAT category code";
  }
  const isZero = toScaled(rate).units === 0n;
  switch (VAT_CATEGORIES[category].rate) {
    case "positive":
      return isZero ? `A standard-rated (${category}) line needs a rate above 0` : undefined;
    case "zero":
    case "none":
      return isZero ? undefined : `A line in VAT category ${category} must have a rate of 0`;
    case "any":
      return undefined;
  }
}

/**
 * The tax and registration identifiers a party can carry, and the EN 16931
 * role each plays:
 * - `vat` — the VAT identifier: BT-31 (seller), BT-48 (buyer);
 * - `legalRegistration` — the legal registration identifier: BT-30, BT-47;
 * - `taxRegistration` — a tax registration that is not a VAT number: BT-32
 *   (EN 16931 has it for the seller only);
 * - `additional` — printed, and carried as seller additional legal
 *   information (BT-33).
 *
 * A closed list, because the role is what an e-invoice export reads, and so
 * that a jurisdiction pack can validate each scheme's format (SIREN's nine
 * digits, an EIN's nine) — that validation is the pack's, not this list's.
 * `other` carries its own label so that someone whose country has no row here
 * yet can still print their identifier; it maps to BT-33. Adding a scheme is
 * adding a row.
 */
export const TAX_ID_SCHEMES = {
  vat: { label: "VAT number", role: "vat" },
  "fr-siren": { label: "SIREN", role: "legalRegistration" },
  "fr-siret": { label: "SIRET", role: "legalRegistration" },
  "ma-ice": { label: "ICE", role: "legalRegistration" },
  "ma-if": { label: "Identifiant fiscal", role: "taxRegistration" },
  "ma-rc": { label: "Registre de commerce", role: "additional" },
  "ma-tp": { label: "Taxe professionnelle", role: "additional" },
  "de-stnr": { label: "Steuernummer", role: "taxRegistration" },
  "gb-crn": { label: "Company registration number", role: "legalRegistration" },
  "us-ein": { label: "EIN", role: "taxRegistration" },
  other: { label: "Other", role: "additional" },
} as const satisfies Record<
  string,
  { label: string; role: "vat" | "legalRegistration" | "taxRegistration" | "additional" }
>;

export type TaxIdScheme = keyof typeof TAX_ID_SCHEMES;
export type TaxIdRole = (typeof TAX_ID_SCHEMES)[TaxIdScheme]["role"];

/** Every scheme except `other`, which carries a label of its own. */
export const NAMED_TAX_ID_SCHEMES = (Object.keys(TAX_ID_SCHEMES) as TaxIdScheme[]).filter(
  (s): s is Exclude<TaxIdScheme, "other"> => s !== "other",
) as [Exclude<TaxIdScheme, "other">, ...Exclude<TaxIdScheme, "other">[]];

/** The schemes that play `role`, in table order. */
export function schemesWithRole(role: TaxIdRole): TaxIdScheme[] {
  return (Object.keys(TAX_ID_SCHEMES) as TaxIdScheme[]).filter(
    (s) => TAX_ID_SCHEMES[s].role === role,
  );
}
