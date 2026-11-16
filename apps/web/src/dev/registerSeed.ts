import {
  assetHash,
  computeTotals,
  creditNoteDraft,
  freezeIssuedRecord,
  planIssue,
  type Asset,
  type Business,
  type Client,
  type Document,
  type DraftDocument,
  type IssuedDocument,
  type IssuedRecord,
  type Payment,
} from "@inevoice/core";
import { CLASSIC, FIXTURE_BUSINESS, fixtureLines, ls001 } from "@inevoice/document";
import { broadcastTransport, EngineClient } from "@inevoice/engine";
import { writeArchive } from "@inevoice/formats";
import { ENGINE_CHANNEL } from "../names";
import { makePdf } from "./minimalPdf";

/**
 * Development only: `__seedRegister(n)` adds `n` generated documents to the
 * library (after `__seedFixture()`, whose business they belong to) — for
 * the register's budgets (SV3: open ≤ 1.5 s and filter ≤ 100 ms at 10,000).
 *
 * About a quarter drafts, most of the rest issued invoices (paid, part
 * paid, unpaid, some overdue), one in twenty a credit note; 60 clients;
 * issue dates over 2024–2026; two currencies. Issued documents are made by
 * core's own issuing rules (`planIssue`, `freezeIssuedRecord`, credit notes
 * by `creditNoteDraft`), all pointing at one small PDF, so each is one the
 * app could have issued. They arrive as one backup through the engine's
 * `importArchive` — the path a restore takes — so the seed writes nothing
 * the engine has not checked. Deterministic: the same `n` gives the same
 * documents.
 */
export async function seedRegister(n = 10_000): Promise<void> {
  const t0 = performance.now();
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
  const base = Date.now();
  let tick = 0;
  const stamp = () => ({ hlc: { ms: base, counter: tick++ }, deviceId: "register-seed" });
  const at = new Date(base).toISOString();

  const names = ["Atlas", "Nordic", "Sahara", "Lumen", "Cobalt", "Vertex", "Harbor", "Quartz", "Meridian", "Orchid", "Granite", "Juniper"];
  const kinds = ["Labs", "Systems", "Trading", "Partners", "Studio"];
  const countries = ["MA", "FR", "DE", "ES", "US", "GB", "PL", "NL", "BE", "JP"] as const;
  const clients: Client[] = Array.from({ length: 60 }, (_, i) => ({
    id: `rc-${String(i).padStart(3, "0")}`,
    name: `${names[i % names.length]} ${kinds[Math.floor(i / names.length) % kinds.length]}`,
    addresses: [{ id: "addr-1", address: { lines: [`${10 + i} Main Street`], city: "City", country: countries[i % countries.length]! } }],
    contacts: [{ id: "contact-1", email: `ap${i}@client.example` }],
    taxIds: [],
    createdAt: at,
    lastChange: stamp(),
  }));

  let business: Business = { ...FIXTURE_BUSINESS, lastChange: stamp() };
  const template = ls001();
  const lines = fixtureLines(26).map((l) => ({ ...l, citations: [] }));
  const sequences = new Map<string, number[]>();
  const documents: Document[] = [];
  const issuedRecords: IssuedRecord[] = [];
  const payments: Payment[] = [];
  const invoices: IssuedDocument[] = [];
  const pdf = new Uint8Array(makePdf([{ text: "Generated register document" }]));
  const pdfAsset: Asset = { hash: await assetHash(pdf), mediaType: "application/pdf", size: pdf.byteLength };
  const today = new Date(base).toISOString().slice(0, 10);

  const day = (i: number) => {
    // Spread over 2024-01-01 … today, in order of creation.
    const start = Date.parse("2024-01-01T00:00:00Z");
    const span = Date.parse(`${today}T00:00:00Z`) - start;
    return new Date(start + Math.floor((span * i) / n)).toISOString().slice(0, 10);
  };
  const plusDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

  const issue = (draft: DraftDocument): IssuedDocument => {
    const probe = planIssue(draft, business, [], stamp());
    if (!probe.ok) throw new Error(`[seed] ${draft.id}: ${probe.errors.map((e) => e.message).join("; ")}`);
    const key = `${probe.allocation.series.id}/${probe.allocation.fiscalYear}`;
    const used = sequences.get(key) ?? [];
    const plan = planIssue(draft, business, used, stamp());
    if (!plan.ok) throw new Error(`[seed] ${draft.id}: ${plan.errors.map((e) => e.message).join("; ")}`);
    if (plan.business) business = plan.business;
    used.push(plan.document.sequence);
    sequences.set(key, used);
    return plan.document;
  };
  const freeze = (doc: IssuedDocument, paid: Payment[]) => {
    const record = freezeIssuedRecord({
      document: doc,
      totals: computeTotals(doc, paid),
      design: { designId: doc.designId, design: JSON.parse(JSON.stringify(CLASSIC)) },
      fonts: [],
      pdf: pdfAsset.hash,
      appVersion: "0.0.0",
      issuedAt: `${doc.issueDate}T12:00:00.000Z`,
    });
    if (!record.ok) throw new Error(`[seed] ${doc.id}: ${record.error}`);
    issuedRecords.push(record.record);
  };

  for (let i = 0; i < n; i++) {
    const client = pick(clients);
    const issueDate = day(i);
    const count = 1 + Math.floor(rand() * 6);
    const first = Math.floor(rand() * 20);
    const { discount: _none, ...plain } = template;
    const draft: DraftDocument = {
      ...plain,
      id: `rd-${String(i).padStart(5, "0")}`,
      buyer: { clientId: client.id, name: client.name, address: client.addresses[0]!.address, taxIds: [], contact: { email: client.contacts[0]!.email! } },
      issueDate,
      dueDate: plusDays(issueDate, 30),
      currency: rand() < 0.8 ? "MAD" : "EUR",
      annexes: [],
      lines: lines.slice(first, first + count),
      createdAt: `${issueDate}T09:00:00.000Z`,
      lastChange: stamp(),
    };
    const r = rand();
    if (r < 0.25) {
      documents.push(draft);
      continue;
    }
    const doc = issue(draft);
    const total = computeTotals(doc, []).total;
    const paid: Payment[] = [];
    const p = rand();
    // Older invoices are mostly paid; recent ones mostly open (some overdue).
    const age = (Date.parse(today) - Date.parse(issueDate)) / 86400000;
    if (age > 60 ? p < 0.85 : p < 0.3) paid.push({ id: `rp-${i}`, documentId: doc.id, amount: total, date: plusDays(issueDate, 20), lastChange: stamp() });
    else if (p < 0.92) paid.push({ id: `rp-${i}`, documentId: doc.id, amount: Math.max(1, Math.floor(total / 2)), date: plusDays(issueDate, 15), lastChange: stamp() });
    documents.push(doc);
    payments.push(...paid);
    freeze(doc, paid);
    invoices.push(doc);
    if (rand() < 0.06 && invoices.length > 1) {
      const credited = creditNoteDraft(doc, { id: `rn-${i}`, issueDate: plusDays(issueDate, 3), createdAt: `${issueDate}T10:00:00.000Z`, lastChange: stamp() });
      if (!credited.ok) throw new Error(`[seed] credit note for ${doc.id}: ${credited.error}`);
      const note = issue(credited.draft);
      documents.push(note);
      freeze(note, []);
    }
  }

  const blob = await writeArchive(
    "backup",
    {
      businesses: [business],
      clients,
      documents,
      payments,
      issuedRecords,
      assets: [{ asset: pdfAsset, bytes: async () => new Blob([pdf]) }],
    },
    { appVersion: "0.0.0", createdAt: at },
  );
  const built = performance.now() - t0;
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
  try {
    const t1 = performance.now();
    const r = await client.execute({ type: "importArchive", file: blob });
    if (!r.ok) throw new Error(`[seed] import: ${r.error.message}`);
    console.info(
      `[dev] register seed: ${documents.length} documents (${issuedRecords.length} issued, ${payments.length} payments) built in ${Math.round(built)} ms, imported in ${Math.round(performance.now() - t1)} ms`,
      r.value,
    );
  } finally {
    client.close();
  }
}
