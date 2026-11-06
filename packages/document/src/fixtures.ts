import type { Business, Client, DraftDocument, Line, Payment } from "@inevoice/core/v3";

/**
 * The worked example in v3 terms — LS-001 as v2's dev fixture builds it: 26
 * lines (every third with a description, rates alternating 20 % and 0 %), a
 * 7.5 % discount, 2,500.00 paid, two annexes cited by two lines, billed in
 * MAD to Łódź Systems. Ids are fixed, so every render of it is the same and
 * field ids stay stable across edits. Used by the render tests, the
 * benchmark and the dev seed (`__seedFixture()`).
 */

const STAMP = { hlc: { ms: Date.parse("2026-10-25T09:00:00.000Z"), counter: 0 }, deviceId: "fixture" };
const AT = "2026-10-25T09:00:00.000Z";

export const FIXTURE_IDS = {
  business: "biz-kestrel",
  lodz: "client-lodz",
  acme: "client-acme",
  ls001: "doc-ls-001",
  surveyAnnex: "annex-survey",
  timesheetAnnex: "annex-timesheet",
} as const;

export const FIXTURE_BUSINESS: Business = {
  id: FIXTURE_IDS.business,
  legalName: "Kestrel Labs SARL",
  address: { lines: ["Avenue Hassan II"], city: "Rabat", postalCode: "10000", country: "MA" },
  taxIds: [{ scheme: "ma-ice", value: "001234567000089" }],
  contact: { email: "billing@kestrellabs.example", phone: "+212 5 37 00 00 00" },
  bankAccounts: [
    {
      id: "acc-bp",
      holder: "Kestrel Labs SARL",
      bankName: "Banque Populaire",
      rib: "190810000000123456789012",
      bic: "BCPOMAMC",
    },
  ],
  defaults: {
    currency: "MAD",
    language: "en",
    terms: { kind: "preset", preset: "net30" },
    designId: "classic",
    paperSize: "a4",
    bankAccountId: "acc-bp",
    lineTax: { category: "S", rate: "20" },
  },
  fiscalYearStart: { month: 1, day: 1 },
  numbering: { code: "KESTREL", series: [] },
  createdAt: AT,
  lastChange: STAMP,
};

export const FIXTURE_CLIENTS: Client[] = [
  {
    id: FIXTURE_IDS.lodz,
    name: "Łódź Systems",
    addresses: [{ id: "addr-1", address: { lines: ["ul. Piotrkowska 104"], city: "Łódź", postalCode: "90-926", country: "PL" } }],
    contacts: [{ id: "contact-1", email: "ap@lodz.example" }],
    taxIds: [{ scheme: "vat", value: "PL7251801126" }],
    createdAt: "2026-02-11T09:00:00.000Z",
    lastChange: STAMP,
  },
  {
    id: FIXTURE_IDS.acme,
    name: "Acme Industries",
    addresses: [{ id: "addr-1", address: { lines: ["12 boulevard d'Anfa"], city: "Casablanca", country: "MA" } }],
    contacts: [{ id: "contact-1", email: "ap@acme.example" }],
    taxIds: [],
    createdAt: "2026-01-04T09:00:00.000Z",
    lastChange: STAMP,
  },
];

/** A stand-in hash for an annex's bytes, where only the record matters (renders, tests). */
export const PLACEHOLDER_ANNEX_HASH = "0".repeat(63) + "1";

export function fixtureLines(count = 26): Line[] {
  return Array.from({ length: count }, (_, i): Line => ({
    id: `line-${String(i + 1).padStart(3, "0")}`,
    title: `Instrumentation run ${String(i + 1).padStart(2, "0")}`,
    ...(i % 3 === 0 ? { description: "Includes calibration and on-site verification." } : {}),
    quantity: String(1 + (i % 4)),
    unit: i % 5 === 4 ? "DAY" : "HUR",
    unitPrice: 45000 + (i % 26) * 1500,
    tax: i % 2 === 0 ? { category: "S", rate: "20" } : { category: "Z", rate: "0" },
    citations: i === 0 ? [FIXTURE_IDS.surveyAnnex] : i === 3 ? [FIXTURE_IDS.surveyAnnex, FIXTURE_IDS.timesheetAnnex] : [],
    custom: {},
  }));
}

/** LS-001 as a draft, with `lineCount` lines (26 by default). Annex hashes are `annexHashes`' or placeholders. */
export function ls001(
  options: { lineCount?: number; annexHashes?: [string, string]; designId?: string } = {},
): DraftDocument {
  const [survey, timesheet] = options.annexHashes ?? [PLACEHOLDER_ANNEX_HASH, PLACEHOLDER_ANNEX_HASH];
  const lodz = FIXTURE_CLIENTS[0]!;
  return {
    id: FIXTURE_IDS.ls001,
    kind: "invoice",
    status: "draft",
    businessId: FIXTURE_IDS.business,
    seller: {
      name: FIXTURE_BUSINESS.legalName,
      address: FIXTURE_BUSINESS.address,
      taxIds: FIXTURE_BUSINESS.taxIds,
      contact: { email: "billing@kestrellabs.example", phone: "+212 5 37 00 00 00" },
    },
    buyer: {
      clientId: lodz.id,
      name: lodz.name,
      address: lodz.addresses[0]!.address,
      taxIds: lodz.taxIds,
      contact: { email: "ap@lodz.example" },
    },
    issueDate: "2026-10-25",
    dueDate: "2026-11-24",
    currency: "MAD",
    language: "en",
    terms: { kind: "preset", preset: "net30" },
    columns: [],
    lines: fixtureLines(options.lineCount ?? 26),
    discount: { kind: "percent", rate: "7.5" },
    paymentAccount: FIXTURE_BUSINESS.bankAccounts[0]!,
    annexes: [
      { id: FIXTURE_IDS.surveyAnnex, assetHash: survey, title: "Łódź site survey" },
      { id: FIXTURE_IDS.timesheetAnnex, assetHash: timesheet, title: "Timesheet Q1" },
    ],
    designId: options.designId ?? "classic",
    paperSize: "a4",
    createdAt: AT,
    lastChange: STAMP,
  };
}

export const LS001_PAYMENTS: Payment[] = [
  { id: "pay-ls001", documentId: FIXTURE_IDS.ls001, amount: 250000, date: "2026-11-02", lastChange: STAMP },
];
