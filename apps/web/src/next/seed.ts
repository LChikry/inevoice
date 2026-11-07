import type { Line } from "@inevoice/core/v3";
import {
  FIXTURE_BUSINESS,
  FIXTURE_CLIENTS,
  FIXTURE_IDS,
  fixtureLines,
  LS001_PAYMENTS,
  ls001,
} from "@inevoice/document";
import { broadcastTransport, EngineClient, type Command } from "@inevoice/engine";
import { makePdf } from "../dev/minimalPdf";
import { ENGINE_CHANNEL, ENGINE_HOLDER, NEXT_DATABASE } from "./names";

/**
 * Development only: `__seedFixture()` at `#/next` wipes the v3 library and
 * seeds the worked example — the business, two clients, LS-001 (26 lines,
 * two annexes with real PDFs, a payment) and a 300-line draft for the
 * performance checks.
 *
 * It goes through the engine's public commands only, so the seeded library
 * is one the app itself could have made. The wipe deletes the database
 * outright: this tab's engine worker is stopped first (its lock passes on),
 * the database is deleted, and the page reloads; the reloaded page sees the
 * flag below and sends the commands to the fresh engine.
 */

const FLAG = "inevoice-next-seed";
export const SEEDED_300 = "doc-300-lines";

/** Starts the wipe; the reload finishes it (`finishSeed`). */
export async function seedNext(): Promise<void> {
  const holder = window as unknown as Record<string, { client: EngineClient; worker: Worker } | undefined>;
  const started = holder[ENGINE_HOLDER];
  if (started) {
    started.client.close();
    started.worker.terminate();
    delete holder[ENGINE_HOLDER];
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(NEXT_DATABASE);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error("Could not delete the database"));
    req.onblocked = () => reject(new Error("Another Inevoice tab holds the library: close it, then run __seedFixture() again"));
  });
  sessionStorage.setItem(FLAG, "1");
  location.hash = `#/next/doc/${FIXTURE_IDS.ls001}`;
  location.reload();
}

/** After the reload: whether a seed is waiting to be sent. */
export function seedPending(): boolean {
  try {
    return sessionStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
}

/**
 * Sends the seed's commands. A client of its own, closed at the end, so
 * the seeding is not in the view's undo history.
 */
export async function finishSeed(): Promise<void> {
  sessionStorage.removeItem(FLAG);
  const client = new EngineClient(broadcastTransport(ENGINE_CHANNEL));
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
  try {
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

    // A long draft, for scrolling and edit → pixels at size.
    await run({ type: "createDraft", businessId: b.id, id: SEEDED_300, clientId: FIXTURE_IDS.acme });
    const long: Line[] = fixtureLines(300).map((l) => ({ ...l, citations: [] }));
    await setDocument(run, SEEDED_300, { lines: long });
    console.info("[dev] seeded: LS-001 and a 300-line draft");
  } finally {
    client.close();
  }
}

async function setDocument(run: (c: Command) => Promise<unknown>, id: string, values: Record<string, unknown>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    await run({ type: "editDocument", id, edit: { op: "set", path: [key], value: value as never } });
  }
}
