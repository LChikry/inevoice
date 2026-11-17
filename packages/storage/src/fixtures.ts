import {
  assetHash,
  computeTotals,
  freezeIssuedRecord,
  type Asset,
  type Business,
  type Client,
  type ClockStamp,
  type DraftDocument,
  type Hlc,
  type IssuedDocument,
  type IssuedRecord,
  type Line,
  type Operation,
  type Payment,
} from "@inevoice/core";
// Test-only: the starter a saved design is copied from (index, not ./design: starters live beside).
import { CLASSIC, type DesignRecord } from "@inevoice/document";
import type { Write } from "./port";

/**
 * Valid v3 records for the storage tests: each builder returns a record its
 * schema accepts, with overrides on top. Test-only; nothing imports it but
 * the tests.
 */

export const NOW = "2026-10-28T09:00:00.000Z";
export const STAMP: ClockStamp = { hlc: { ms: Date.parse(NOW), counter: 0 }, deviceId: "dev-a" };

export function stamp(ms: number, counter = 0, deviceId = "dev-a"): ClockStamp {
  return { hlc: { ms, counter }, deviceId };
}

export function business(id = "biz1", overrides: Partial<Business> = {}): Business {
  return {
    id,
    legalName: "Atelier Nord SARL",
    address: { lines: ["12 rue de la Paix"], city: "Paris", country: "FR" },
    taxIds: [],
    bankAccounts: [],
    defaults: { currency: "EUR", language: "fr", designId: "classic", paperSize: "a4" },
    fiscalYearStart: { month: 1, day: 1 },
    numbering: { code: "ACME", series: [] },
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}

export function client(id = "c1", overrides: Partial<Client> = {}): Client {
  return {
    id,
    name: "Acme Industries",
    addresses: [],
    contacts: [],
    taxIds: [],
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}

export function line(id = "l1", overrides: Partial<Line> = {}): Line {
  return {
    id,
    title: "Site survey",
    quantity: "1",
    unit: "HUR",
    unitPrice: 10000,
    tax: { category: "S", rate: "20" },
    citations: [],
    custom: {},
    ...overrides,
  };
}

type DraftInvoice = Extract<DraftDocument, { kind: "invoice" }>;

export function draft(id = "doc1", overrides: Partial<DraftInvoice> = {}): DraftInvoice {
  return {
    id,
    kind: "invoice",
    status: "draft",
    businessId: "biz1",
    seller: { name: "Atelier Nord SARL", address: { lines: [] }, taxIds: [] },
    issueDate: "2026-10-28",
    currency: "EUR",
    language: "fr",
    columns: [],
    lines: [line()],
    annexes: [],
    designId: "classic",
    paperSize: "a4",
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}

/** `doc` as issued: numbered `ACME-26-000<sequence>` in series `s-inv`, fiscal year 2026. */
export function issued(
  doc: DraftInvoice,
  sequence: number,
  overrides: Partial<Extract<IssuedDocument, { kind: "invoice" }>> = {},
): Extract<IssuedDocument, { kind: "invoice" }> {
  const { deletedAt: _, ...rest } = doc;
  return {
    ...rest,
    status: "issued",
    number: `ACME-26-${String(sequence).padStart(4, "0")}`,
    series: "s-inv",
    fiscalYear: 2026,
    sequence,
    ...overrides,
  };
}

export function issuedRecord(
  document: IssuedDocument,
  pdf: string,
  fonts: string[] = [],
): IssuedRecord {
  const made = freezeIssuedRecord({
    document,
    totals: computeTotals(document, []),
    design: { designId: document.designId, design: { theme: "plain" } },
    fonts,
    pdf,
    appVersion: "0.1.0",
    issuedAt: NOW,
  });
  if (!made.ok) throw new Error(made.error);
  return made.record;
}

export function payment(
  id: string,
  documentId: string,
  amount: number,
  date = "2026-10-28",
): Payment {
  return { id, documentId, amount, date, lastChange: STAMP };
}

export function operation(id: string, documentId: string, hlc: Hlc, deviceId = "dev-a"): Operation {
  return {
    id,
    documentId,
    hlc,
    deviceId,
    kind: "setLineField",
    forward: [{ op: "replace", path: ["lines", 0, "title"], value: id }],
    inverse: [{ op: "replace", path: ["lines", 0, "title"], value: "Site survey" }],
  };
}

/** A PDF's bytes and its asset record, named by their real SHA-256. */
export async function pdfAsset(...content: number[]): Promise<{ asset: Asset; bytes: Blob }> {
  const data = new Uint8Array([0x25, 0x50, 0x44, 0x46, ...content]);
  const bytes = new Blob([data.buffer as ArrayBuffer], { type: "application/pdf" });
  return {
    asset: {
      hash: await assetHash(data),
      mediaType: "application/pdf",
      size: data.byteLength,
      originalName: "survey.pdf",
    },
    bytes,
  };
}

export async function bytesOf(blob: Blob | undefined): Promise<number[]> {
  return blob ? [...new Uint8Array(await blob.arrayBuffer())] : [];
}

/** The writes that issue `doc` as number `sequence`: the document, its record, its PDF. */
export async function issueWrites(doc: DraftInvoice, sequence: number): Promise<Write[]> {
  const pdf = await pdfAsset(sequence, ...doc.id.split("").map((c) => c.charCodeAt(0)));
  const document = issued(doc, sequence);
  return [
    { op: "put", table: "assets", record: pdf.asset, bytes: pdf.bytes },
    { op: "put", table: "documents", record: document },
    { op: "put", table: "issuedRecords", record: issuedRecord(document, pdf.asset.hash) },
  ];
}

/** A saved design: Classic, copied and named. */
export function design(id = "des1", overrides: Partial<DesignRecord> = {}): DesignRecord {
  return {
    ...structuredClone(CLASSIC),
    id,
    name: "Classic (edited)",
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}
