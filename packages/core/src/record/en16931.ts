import type { Document } from "./document";
import { TAX_ID_SCHEMES, type TaxIdRole } from "./tax";
import type { DocumentTotals } from "./totals";

/**
 * Where each EN 16931 business term lives in the record — the map a
 * structured export (CII for Factur-X/ZUGFeRD, UBL for Peppol; tasks C2, C3)
 * reads, kept here so the record cannot drift away from it unnoticed: a test
 * resolves every path on a fully filled sample document.
 *
 * A path walks the document (or its computed totals) from the root:
 * - a key or index — that field;
 * - `"*"` — every element of an array (a per-line term);
 * - `{ firstOf }` — the first of these keys that is present;
 * - `{ taxIdRole }` — the first tax identifier whose scheme plays that role.
 *
 * Amounts are in minor units on the record; an export writes them as
 * decimals with the currency's exponent. Term names are EN 16931's, as Peppol
 * BIS Billing 3.0 publishes them.
 */

export type PathStep =
  | string
  | number
  | { firstOf: readonly string[] }
  | { taxIdRole: TaxIdRole };

export interface TermMapping {
  term: string;
  name: string;
  /** What the path starts from: the document, or `computeTotals` of it. */
  source: "document" | "totals";
  path: readonly PathStep[];
  /** The record's value → the code the e-invoice carries. */
  codes?: Readonly<Record<string, string>>;
  /** Only documents of this kind have the term. */
  appliesTo?: Document["kind"];
  /** What an export must know beyond the path. */
  note?: string;
}

export interface UnmappedTerm {
  term: string;
  name: string;
  /** Why the record has no home for it yet, or why it needs none. */
  reason: string;
}

const doc = (
  term: string,
  name: string,
  path: readonly PathStep[],
  extra: Partial<TermMapping> = {},
): TermMapping => ({ term, name, source: "document", path, ...extra });

const totals = (
  term: string,
  name: string,
  path: readonly PathStep[],
  note?: string,
): TermMapping => ({ term, name, source: "totals", path, ...(note !== undefined ? { note } : {}) });

/** The value of the first tax identifier of `party` whose scheme plays `role`. */
const taxId = (party: "seller" | "buyer", role: TaxIdRole): PathStep[] => [
  party,
  "taxIds",
  { taxIdRole: role },
  "value",
];

const address = (party: "seller" | "buyer", terms: readonly string[]): TermMapping[] => {
  const who = party === "seller" ? "Seller" : "Buyer";
  const [line1, line2, line3, city, postCode, subdivision, country] = terms as [
    string, string, string, string, string, string, string,
  ];
  const at = (...rest: PathStep[]) => [party, "address", ...rest];
  return [
    doc(line1, `${who} address line 1`, at("lines", 0)),
    doc(line2, `${who} address line 2`, at("lines", 1)),
    doc(line3, `${who} address line 3`, at("lines", 2)),
    doc(city, `${who} city`, at("city")),
    doc(postCode, `${who} post code`, at("postalCode")),
    doc(subdivision, `${who} country subdivision`, at("subdivision")),
    doc(country, `${who} country code`, at("country"), {
      note: "Kosovo is XK on the record; the EN 16931 country list codes it 1A.",
    }),
  ];
};

const contact = (party: "seller" | "buyer", terms: readonly string[]): TermMapping[] => {
  const who = party === "seller" ? "Seller" : "Buyer";
  const [group, point, phone, email] = terms as [string, string, string, string];
  return [
    doc(group, `${who.toUpperCase()} CONTACT`, [party, "contact"]),
    doc(point, `${who} contact point`, [party, "contact", "name"]),
    doc(phone, `${who} contact telephone number`, [party, "contact", "phone"]),
    doc(email, `${who} contact email address`, [party, "contact", "email"]),
  ];
};

export const EN16931_MAPPING: readonly TermMapping[] = [
  doc("BT-1", "Invoice number", ["number"]),
  doc("BT-2", "Invoice issue date", ["issueDate"]),
  doc("BT-3", "Invoice type code", ["kind"], {
    codes: { invoice: "380", creditNote: "381" },
  }),
  doc("BT-5", "Invoice currency code", ["currency"], {
    note:
      "EN 16931 amounts carry at most 2 decimals (BR-DEC-*): a document in a " +
      "3-decimal currency (BHD, KWD, OMR…) cannot be exported as is.",
  }),
  doc("BT-9", "Payment due date", ["dueDate"]),
  doc("BT-20", "Payment terms", ["terms"], {
    note: "As text: a preset's label in the document's language, or the custom text.",
  }),
  doc("BT-22", "Invoice note", ["notes"]),
  doc("BT-25", "Preceding Invoice reference", ["creditFor", "number"], {
    appliesTo: "creditNote",
  }),
  doc("BT-26", "Preceding Invoice issue date", ["creditFor", "issueDate"], {
    appliesTo: "creditNote",
  }),

  doc("BT-27", "Seller name", ["seller", "name"]),
  doc("BT-28", "Seller trading name", ["seller", "displayName"]),
  doc("BT-30", "Seller legal registration identifier", taxId("seller", "legalRegistration"), {
    note: "With its ISO 6523 scheme, derived from the tax-id scheme (SIRET: 0009).",
  }),
  doc("BT-31", "Seller VAT identifier", taxId("seller", "vat")),
  doc("BT-32", "Seller tax registration identifier", taxId("seller", "taxRegistration")),
  doc("BT-33", "Seller additional legal information", taxId("seller", "additional"), {
    note: "The path finds the first; an export joins every `additional` identifier with its label.",
  }),
  doc("BG-5", "SELLER POSTAL ADDRESS", ["seller", "address"]),
  ...address("seller", ["BT-35", "BT-36", "BT-162", "BT-37", "BT-38", "BT-39", "BT-40"]),
  ...contact("seller", ["BG-6", "BT-41", "BT-42", "BT-43"]),

  doc("BT-44", "Buyer name", ["buyer", "name"]),
  doc("BT-45", "Buyer trading name", ["buyer", "displayName"]),
  doc("BT-47", "Buyer legal registration identifier", taxId("buyer", "legalRegistration")),
  doc("BT-48", "Buyer VAT identifier", taxId("buyer", "vat")),
  doc("BG-8", "BUYER POSTAL ADDRESS", ["buyer", "address"]),
  ...address("buyer", ["BT-50", "BT-51", "BT-163", "BT-52", "BT-53", "BT-54", "BT-55"]),
  ...contact("buyer", ["BG-9", "BT-56", "BT-57", "BT-58"]),

  doc("BT-84", "Payment account identifier", [
    "paymentAccount",
    { firstOf: ["iban", "rib", "accountNumber"] },
  ]),
  doc("BT-85", "Payment account name", ["paymentAccount", "holder"]),
  doc("BT-86", "Payment service provider identifier", ["paymentAccount", "bic"]),

  totals("BT-106", "Sum of Invoice line net amount", ["subtotal"]),
  totals(
    "BT-107",
    "Sum of allowances on document level",
    ["discountAmount"],
    "The discount is one amount on the record. EN 16931 wants one allowance per VAT " +
      "category (BG-20, with BT-95); an export builds them from the lines' shares.",
  ),
  totals("BT-110", "Invoice total VAT amount", ["taxAmount"]),
  totals("BT-112", "Invoice total amount with VAT", ["total"]),
  totals("BT-113", "Paid amount", ["paid"]),
  totals("BT-115", "Amount due for payment", ["balanceDue"]),

  doc("BT-126", "Invoice line identifier", ["lines", "*", "id"]),
  doc("BT-129", "Invoiced quantity", ["lines", "*", "quantity"], {
    note: "A credit line is exported with its quantity negated and its price positive (BT-146).",
  }),
  doc("BT-130", "Invoiced quantity unit of measure code", ["lines", "*", "unit"]),
  totals("BT-131", "Invoice line net amount", ["lines", "*", "amount"]),
  doc("BT-146", "Item net price", ["lines", "*", "unitPrice"], {
    note:
      "BR-27: the item net price shall not be negative. The record's credit line has a " +
      "negative unit price; an export writes −quantity at +price, the same amount.",
  }),
  doc("BT-151", "Invoiced item VAT category code", ["lines", "*", "tax", "category"]),
  doc("BT-152", "Invoiced item VAT rate", ["lines", "*", "tax", "rate"], {
    note: "Omitted for category O (BR-O-05), whose rate the record holds at 0.",
  }),
  doc("BT-153", "Item name", ["lines", "*", "title"]),
  doc("BT-154", "Item description", ["lines", "*", "description"]),

  doc("BG-24", "ADDITIONAL SUPPORTING DOCUMENTS", ["annexes", "*"]),
  doc("BT-123", "Supporting document description", ["annexes", "*", "title"]),
  doc("BT-125", "Attached document", ["annexes", "*", "assetHash"], {
    note: "The export embeds the asset's bytes, with its media type and file name.",
  }),
];

export const EN16931_UNMAPPED: readonly UnmappedTerm[] = [
  {
    term: "BT-10",
    name: "Buyer reference",
    reason:
      "No home yet. Peppol requires a buyer reference or an order reference, and Germany's " +
      "XRechnung uses it for the Leitweg-ID; it joins the document with C2/C3.",
  },
  {
    term: "BT-13",
    name: "Purchase order reference",
    reason: "No home yet: nothing in the app records the buyer's order number today.",
  },
  {
    term: "BT-23",
    name: "Business process type",
    reason: "Not record data: the export sets it for the profile it writes (Peppol, Factur-X).",
  },
  {
    term: "BT-24",
    name: "Specification identifier",
    reason: "Not record data: the export sets it for the profile it writes.",
  },
  {
    term: "BT-29",
    name: "Seller identifier",
    reason: "No home yet: identifiers such as a GLN or DUNS number are not tax-id schemes yet.",
  },
  {
    term: "BT-34",
    name: "Seller electronic address",
    reason: "No home yet: a Peppol endpoint id belongs to the Peppol pack (C3).",
  },
  {
    term: "BT-46",
    name: "Buyer identifier",
    reason: "No home yet, as BT-29.",
  },
  {
    term: "BT-49",
    name: "Buyer electronic address",
    reason: "No home yet, as BT-34.",
  },
  {
    term: "BT-72",
    name: "Actual delivery date",
    reason: "No home yet: the app records when a document is issued, not when work was delivered.",
  },
  {
    term: "BG-14",
    name: "Invoicing period",
    reason:
      "No home yet (BT-73, BT-74): billing a period of work is common for people working " +
      "alone; it needs a document field and a place in the designs.",
  },
  {
    term: "BT-81",
    name: "Payment means type code",
    reason:
      "No home yet: nothing records how a document is to be paid. A payment account implies " +
      "credit transfer, but cash, card and direct debit have no field.",
  },
  {
    term: "BT-83",
    name: "Remittance information",
    reason: "No home yet: an export can default it to the document number.",
  },
  {
    term: "BT-95",
    name: "Document level allowance VAT category code",
    reason: "Derived: one allowance per VAT category, from the lines' discount shares (BT-107).",
  },
  {
    term: "BT-109",
    name: "Invoice total amount without VAT",
    reason: "Derived: BT-106 − BT-107; the record has no document-level charges.",
  },
  {
    term: "BG-23",
    name: "VAT breakdown",
    reason:
      "Derived per category and rate from the lines' tax bases (BT-116) and taxes (BT-117). " +
      "Open question for C2: BR-CO-17 rounds each category's tax once, from its taxable " +
      "amount, while the totals round each line's tax; the two can differ by a minor unit " +
      "per line in a category.",
  },
  {
    term: "BT-122",
    name: "Supporting document reference",
    reason: "Derived: the annex's letter (A, B…), which is its position in the list.",
  },
  {
    term: "BT-120",
    name: "VAT exemption reason text",
    reason:
      "No home yet. EN 16931 requires a reason (text or BT-121 code) for the exempt, " +
      "reverse-charge, intra-community, export and not-subject categories (E, AE, K, G, O).",
  },
  {
    term: "BT-121",
    name: "VAT exemption reason code",
    reason: "No home yet, as BT-120.",
  },
];

/**
 * The values a term has on `document`: one for a document-level term, one per
 * line for a per-line term, none where the document has nothing there.
 * Never throws: a missing step yields nothing.
 */
export function en16931Values(
  mapping: TermMapping,
  document: Document,
  documentTotals: DocumentTotals,
): unknown[] {
  if (!isObject(mapping) || !Array.isArray(mapping.path)) return [];
  let current: unknown[] = [mapping.source === "totals" ? documentTotals : document];
  for (const step of mapping.path as unknown[]) current = current.flatMap((v) => walk(v, step));
  const codes: unknown = mapping.codes;
  if (codes === undefined) return current;
  // A code is looked up only for a string value, as an own key: converting
  // anything else to a key could throw.
  return current.map((v) =>
    isObject(codes) && typeof v === "string" && Object.hasOwn(codes, v) ? codes[v] : undefined,
  );
}

function walk(value: unknown, step: unknown): unknown[] {
  if (!isObject(value)) return [];
  if (step === "*") return Array.isArray(value) ? Array.from(value, (v): unknown => v) : [];
  if (typeof step === "string" || typeof step === "number") return own(value, step);
  if (!isObject(step)) return [];
  const firstOf = step["firstOf"];
  if (Array.isArray(firstOf)) {
    for (const key of firstOf) {
      if (typeof key !== "string") continue;
      const found = own(value, key);
      if (found.length > 0) return found;
    }
    return [];
  }
  const role = step["taxIdRole"];
  if (!Array.isArray(value)) return [];
  const roles = TAX_ID_SCHEMES as Record<string, { role: TaxIdRole }>;
  const hit = value.find((id: unknown) => {
    const scheme = isObject(id) ? id["scheme"] : undefined;
    if (typeof scheme !== "string" || !Object.hasOwn(roles, scheme)) return false;
    return roles[scheme]!.role === role;
  });
  return hit === undefined ? [] : [hit];
}

function own(value: Record<string, unknown>, key: string | number): unknown[] {
  if (!Object.hasOwn(value, key)) return [];
  const v = value[key];
  return v === undefined ? [] : [v];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
