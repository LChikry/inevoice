import {
  newAnnex,
  newId,
  newInvoice,
  partyFromClient,
  type Annex,
  type Client,
  type Invoice,
  type LineItem,
  type Profile,
} from "@inevoice/core";
import { replaceAllData } from "../data";
import { makePdf, type FixturePage } from "./minimalPdf";

/**
 * Dev-only seed data for the verification walkthrough: two clients, a
 * multi-page invoice with annexes (one of them rotated, one with a
 * non-Latin-1 title), a one-off unregistered invoice, and a profile.
 *
 * Loaded through a dynamic import guarded by `import.meta.env.DEV`, so none of
 * this — nor the PDF writer it uses — reaches the production bundle.
 *
 * Call `__seedFixture()` from the console. It wipes the database first, so it
 * is repeatable and never half-merges with whatever was there.
 */

/** An annex's record and, beside it, the PDF it stands for. */
function annex(
  title: string,
  fileName: string,
  pages: FixturePage[],
): { record: Annex; data: Blob } {
  const data = new Blob([makePdf(pages).buffer as ArrayBuffer], { type: "application/pdf" });
  return { record: newAnnex({ title, fileName, data }), data };
}

function item(partial: Partial<LineItem>): LineItem {
  return {
    id: newId(),
    title: "Work",
    qty: 1,
    unitPrice: 10000,
    taxPct: 0,
    annexRefs: [],
    ...partial,
  };
}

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

export async function seedFixture(): Promise<void> {
  const acme: Client = {
    id: newId(),
    name: "Acme Industries",
    acronym: "AI",
    createdAt: new Date("2026-01-04").toISOString(),
    email: "ap@acme.example",
    address: "Casablanca",
  };
  const lodz: Client = {
    id: newId(),
    name: "Łódź Systems",
    acronym: "LS",
    createdAt: new Date("2026-02-11").toISOString(),
    address: "Łódź, Poland",
  };
  // A long invoice: enough rows to flow past one A4 page, so the editor's page
  // breaks and the PDF's multi-page footer placement both get exercised.
  const surveyAnnex = annex("Łódź site survey", "site-survey.pdf", [
    { text: "Site survey - page 1" },
    { text: "Site survey - page 2" },
  ]);
  const timesheetAnnex = annex("Timesheet Q1", "timesheet-q1.pdf", [
    { text: "Timesheet - rotated page", rotate: 90 },
  ]);

  const longItems = Array.from({ length: 26 }, (_, i) =>
    item({
      title: `Instrumentation run ${String(i + 1).padStart(2, "0")}`,
      ...(i % 3 === 0 ? { description: "Includes calibration and on-site verification." } : {}),
      qty: 1 + (i % 4),
      unitPrice: 45000 + i * 1500,
      taxPct: i % 2 === 0 ? 20 : 0,
    }),
  );
  longItems[0]!.annexRefs = [surveyAnnex.record.id];
  longItems[3]!.annexRefs = [surveyAnnex.record.id, timesheetAnnex.record.id];

  const big: Invoice = newInvoice(PROFILE, {
    clientId: lodz.id,
    number: "LS-001",
    billTo: partyFromClient(lodz),
    items: longItems,
    discount: { kind: "pct", value: 7.5 },
    paid: 250000,
    annexes: [surveyAnnex.record, timesheetAnnex.record],
  });

  // A credit line — the input that used to throw out of computeTotals (F2).
  const credit: Invoice = newInvoice(PROFILE, {
    clientId: acme.id,
    number: "AI-001",
    billTo: partyFromClient(acme),
    items: [
      item({ title: "Consulting, February", unitPrice: 320000, taxPct: 20 }),
      item({ title: "Credit — cancelled workshop", unitPrice: -80000, taxPct: 20 }),
    ],
    discount: { kind: "fixed", value: 15000 },
  });

  const oneOff: Invoice = newInvoice(PROFILE, {
    number: "WAL-001",
    billTo: { name: "Walk-in Client" },
    status: "final",
    items: [item({ title: "One-off calibration", unitPrice: 60000 })],
  });

  await replaceAllData({
    profile: PROFILE,
    clients: [acme, lodz],
    invoices: [
      {
        invoice: big,
        annexBytes: new Map([
          [surveyAnnex.record.id, surveyAnnex.data],
          [timesheetAnnex.record.id, timesheetAnnex.data],
        ]),
      },
      { invoice: credit, annexBytes: new Map() },
      { invoice: oneOff, annexBytes: new Map() },
    ],
  });
}

declare global {
  // eslint-disable-next-line no-var
  var __seedFixture: (() => Promise<void>) | undefined;
}

export function installDevFixture(): void {
  globalThis.__seedFixture = async () => {
    // The v3 app (#/next) has its own library and its own seed.
    if (location.hash.startsWith("#/next")) {
      const { seedNext } = await import("../next/seed");
      return seedNext();
    }
    await seedFixture();
    location.reload();
  };
  console.info("[dev] fixture available — run __seedFixture() to reseed the database");
}
