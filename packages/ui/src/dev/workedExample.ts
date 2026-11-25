import type { Line } from "@inevoice/core";
import { FIXTURE_BUSINESS, FIXTURE_CLIENTS, FIXTURE_IDS, fixtureLines, LS001_PAYMENTS, ls001 } from "@inevoice/document";
import type { Command, EngineClient } from "@inevoice/engine";
import { makePdf } from "./minimalPdf";

/** The 300-line draft the seed adds, for scrolling and edit → pixels at size. */
export const SEEDED_300 = "doc-300-lines";

/**
 * Development only: sends the worked example to an empty library — the
 * business, two clients, LS-001 (26 lines, two annexes with real PDFs, a
 * payment) and a 300-line draft — through the engine's public commands
 * only, so the seeded library is one the app itself could have made. Each
 * app wipes its library its own way first (the web deletes its database,
 * the desktop its library file). Waits for `client` to connect.
 */
export async function seedWorkedExample(client: EngineClient): Promise<void> {
  await new Promise<void>((resolve) => {
    if (client.connected) resolve();
    else {
      const off = client.onConnection((c) => {
        if (c) {
          off();
          resolve();
        }
      });
    }
  });
  const run = async (command: Command): Promise<unknown> => {
    const r = await client.execute(command);
    if (!r.ok) throw new Error(`[seed] ${command.type}: ${r.error.message}`);
    return r.value;
  };
  const b = FIXTURE_BUSINESS;
  await run({ type: "createBusiness", id: b.id, legalName: b.legalName });
  for (const key of ["address", "taxIds", "contact", "bankAccounts", "defaults", "fiscalYearStart", "numbering"] as const) {
    await run({ type: "editBusiness", id: b.id, edit: { op: "set", path: [key], value: b[key] as never } });
  }
  for (const c of FIXTURE_CLIENTS) {
    await run({ type: "createClient", id: c.id, name: c.name });
    for (const key of ["addresses", "contacts", "taxIds"] as const) {
      await run({ type: "editClient", id: c.id, edit: { op: "set", path: [key], value: c[key] as never } });
    }
  }
  const survey = (await run({
    type: "putAsset",
    asset: { mediaType: "application/pdf", originalName: "site-survey.pdf", bytes: new Uint8Array(makePdf([{ text: "Site survey - page 1" }, { text: "Site survey - page 2" }])) },
  })) as string;
  const timesheet = (await run({
    type: "putAsset",
    asset: { mediaType: "application/pdf", originalName: "timesheet-q1.pdf", bytes: new Uint8Array(makePdf([{ text: "Timesheet - rotated page", rotate: 90 }])) },
  })) as string;

  const doc = ls001({ annexHashes: [survey, timesheet] });
  await run({ type: "createDraft", businessId: b.id, id: doc.id, clientId: FIXTURE_IDS.lodz });
  for (const annex of doc.annexes) await run({ type: "editDocument", id: doc.id, edit: { op: "attachAnnex", annex } });
  await setDocument(run, doc.id, {
    issueDate: doc.issueDate,
    terms: doc.terms,
    dueDate: doc.dueDate,
    lines: doc.lines,
    discount: doc.discount,
  });
  for (const p of LS001_PAYMENTS) {
    await run({ type: "recordPayment", id: p.id, documentId: p.documentId, amount: p.amount, date: p.date });
  }

  await run({ type: "createDraft", businessId: b.id, id: SEEDED_300, clientId: FIXTURE_IDS.acme });
  const long: Line[] = fixtureLines(300).map((l) => ({ ...l, citations: [] }));
  await setDocument(run, SEEDED_300, { lines: long });
}

async function setDocument(run: (c: Command) => Promise<unknown>, id: string, values: Record<string, unknown>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    await run({ type: "editDocument", id, edit: { op: "set", path: [key], value: value as never } });
  }
}
