import { newAnnex, newInvoice, type Invoice, type LineItem, type Profile } from "@invoice-maker/core";

/**
 * LS-001 as `apps/web/src/dev/fixture.ts` builds it: 26 lines, a 7.5 %
 * discount, an amount paid, two annexes cited by two lines. Ids are fixed so
 * every run renders the same document and field ids stay stable across edits.
 *
 * One line is extra: a French + Arabic line, for the shaping check.
 */

const PROFILE: Profile = {
  from: {
    name: "Kestrel Labs SARL",
    email: "billing@kestrellabs.example",
    phone: "+212 5 37 00 00 00",
    address: "Rabat, Morocco",
  },
  footer: {
    bank: {
      accountName: "Kestrel Labs SARL",
      bankName: "Banque Populaire",
      iban: "MA64 0111 0000 0000 0000 0000 123",
      swift: "BCPOMAMC",
    },
  },
  defaultCurrency: "MAD",
  defaultLanguage: "en",
  defaultTerms: { preset: "net30" },
};

function annexRecord(id: string, title: string, fileName: string) {
  return { ...newAnnex({ title, fileName, data: new Blob([new Uint8Array(1024)]) }), id };
}

export function lodzInvoice(options: { shapingLine?: boolean } = {}): Invoice {
  const survey = annexRecord("annex-survey", "Łódź site survey", "site-survey.pdf");
  const timesheet = annexRecord("annex-timesheet", "Timesheet Q1", "timesheet-q1.pdf");

  const items: LineItem[] = Array.from({ length: 26 }, (_, i) => ({
    id: `item-${String(i + 1).padStart(2, "0")}`,
    title: `Instrumentation run ${String(i + 1).padStart(2, "0")}`,
    ...(i % 3 === 0 ? { description: "Includes calibration and on-site verification." } : {}),
    qty: 1 + (i % 4),
    unitPrice: 45000 + i * 1500,
    taxPct: i % 2 === 0 ? 20 : 0,
    annexRefs: [],
  }));
  items[0]!.annexRefs = [survey.id];
  items[3]!.annexRefs = [survey.id, timesheet.id];

  if (options.shapingLine) {
    items.push({
      id: "item-shaping",
      title: "Œuvre « finale » — façade, fjord, ﬁ ﬂ",
      description: "شكراً لتعاملكم — فاتورة رقم ١٢٣ (Arabic, right to left, joined letters)",
      qty: 1,
      unitPrice: 0,
      taxPct: 0,
      annexRefs: [],
    });
  }

  const invoice = newInvoice(PROFILE, {
    clientId: "client-lodz",
    number: "LS-001",
    issueDate: "2026-10-25",
    billTo: { name: "Łódź Systems", address: "Łódź, Poland" },
    items,
    discount: { kind: "pct", value: 7.5 },
    paid: 250000,
    annexes: [survey, timesheet],
  });
  return { ...invoice, id: "invoice-ls-001", createdAt: "2026-10-25T09:00:00.000Z", updatedAt: "2026-10-25T09:00:00.000Z" };
}
