import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CURRENCIES } from "../currencies";
import { ClientSchema as V2ClientSchema, InvoiceJSONSchema, ProfileSchema } from "../schema";
import type { Client as V2Client, Invoice, Profile } from "../types";
import {
  amountBoundProblem,
  AssetSchema,
  BusinessSchema,
  ClientSchema,
  DocumentSchema,
  PaymentSchema,
} from "../v3";
import { convertV2, type AnnexFile } from "./convert";

/**
 * The conversion over libraries the v2 schemas accept — the shapes a v2
 * build could have stored, not arbitrary values that almost never parse.
 * Every generated row is asserted v2-valid rather than filtered, so a
 * generator that drifts fails instead of testing less.
 *
 * What must hold for each: nothing throws; every v2 invoice and client is
 * either made or in the report's `skipped`; every record made parses with
 * its v3 schema, and every document stays within the amount bound with its
 * payments.
 */

const OPTIONS = { deviceId: "dev", now: "2026-10-28T12:00:00.000Z", businessId: "biz" };

const text = fc.oneof(
  fc.constant(""),
  fc.string({ maxLength: 12 }),
  fc.constantFrom("Acme", "Łódź", " x "),
);
const id = fc.oneof(
  { weight: 9, arbitrary: fc.stringMatching(/^[A-Za-z0-9_-]{1,12}$/) },
  { weight: 1, arbitrary: fc.string({ minLength: 1, maxLength: 8 }) },
);
const isoDate = fc
  .date({
    min: new Date("2020-01-01T00:00:00Z"),
    max: new Date("2030-12-31T00:00:00Z"),
    noInvalidDate: true,
  })
  .map((d) => d.toISOString().slice(0, 10));
const isoDateTime = fc
  .date({
    min: new Date("2020-01-01T00:00:00Z"),
    max: new Date("2030-12-31T00:00:00Z"),
    noInvalidDate: true,
  })
  .map((d) => d.toISOString());
const optional = <T>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: undefined });
/** An object without the keys whose value is `undefined`, as `exactOptional` wants. */
const defined = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const party = fc
  .record({
    name: optional(text),
    email: optional(text),
    phone: optional(text),
    address: optional(fc.oneof(text, fc.constant("Rue 1\n\n75001 Paris"))),
    website: optional(text),
  })
  .map(defined);

const bank = fc
  .record({
    accountName: optional(text),
    bankName: optional(text),
    iban: optional(fc.oneof(text, fc.constant("MA64 0111 0000 0000 0000 0000 123"))),
    rib: optional(text),
    swift: optional(text),
    accountNumber: optional(text),
  })
  .map(defined);

const footer = fc
  .record({ note: optional(text), bank: optional(bank), extra: optional(text) })
  .map(defined);

const terms = fc.oneof(
  fc.record({ preset: fc.constantFrom("receipt", "net15", "net30", "net45" as const) }),
  fc.record({ text }),
);

const quantity = fc.oneof(
  fc.integer({ min: 0, max: 10_000 }),
  fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }),
  fc.constantFrom(0.5, 1.25, 0.1 + 0.2, 1e-7),
);
const percent = fc.oneof(
  fc.constantFrom(0, 5.5, 8.875, 20, 100),
  fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
);

const annexes = fc.uniqueArray(
  fc.record({
    id,
    title: text,
    fileName: fc.constantFrom("a.pdf", "b.pdf", ""),
    sizeBytes: fc.integer({ min: 1, max: 9 }),
  }),
  { maxLength: 3, selector: (a) => a.id },
);

const invoice: fc.Arbitrary<Invoice> = annexes.chain((list) =>
  fc
    .record({
      id,
      clientId: optional(fc.constantFrom("c1", "c2", "ghost")),
      status: fc.constantFrom("draft", "final" as const),
      language: fc.constantFrom("en", "fr" as const),
      currency: fc.constantFrom(...CURRENCIES.map((c) => c.code)),
      number: optional(text),
      issueDate: isoDate,
      dueDate: optional(isoDate),
      terms: optional(terms),
      from: party,
      billTo: party,
      items: fc.uniqueArray(
        fc
          .record({
            id,
            title: text,
            description: optional(text),
            qty: quantity,
            unitPrice: fc.integer({ min: -1e9, max: 1e9 }),
            taxPct: percent,
            annexRefs: fc.subarray(list.map((a) => a.id)),
          })
          .map(defined),
        { maxLength: 4, selector: (i) => i.id },
      ),
      discount: optional(
        fc.oneof(
          fc.record({ kind: fc.constant("pct" as const), value: percent }),
          fc.record({
            kind: fc.constant("fixed" as const),
            value: fc.integer({ min: 0, max: 1e8 }),
          }),
        ),
      ),
      paid: optional(fc.integer({ min: 0, max: 1e9 })),
      showTax: optional(fc.boolean()),
      footer,
      slots: fc.record({
        header: fc.constantFrom("header/A", "header/B" as const),
        parties: fc.constantFrom("parties/A", "parties/B" as const),
        items: fc.constant("items/A" as const),
        totals: fc.constant("totals/A" as const),
        footer: fc.constant("footer/A" as const),
      }),
      createdAt: isoDateTime,
      updatedAt: isoDateTime,
    })
    .map((r) => defined({ schemaVersion: 2 as const, ...r, annexes: list }) as Invoice),
);

const client: fc.Arbitrary<V2Client> = fc
  .record({
    id: fc.constantFrom("c1", "c2", "c3"),
    name: fc.oneof(
      fc.constantFrom("Acme Industries", "Łódź Systems"),
      fc.string({ minLength: 1, maxLength: 8 }),
    ),
    acronym: fc.constantFrom("AI", "LS", "X"),
    createdAt: isoDateTime,
    email: optional(text),
    address: optional(text),
  })
  // `defined` drops the keys left undefined, as v2 stores them.
  .map((c) => defined(c) as V2Client);

const profile: fc.Arbitrary<Profile | undefined> = optional(
  fc
    .record({
      from: party,
      footer,
      defaultCurrency: optional(fc.constantFrom("USD", "MAD", "EUR", "MGA")),
      defaultLanguage: optional(fc.constantFrom("en", "fr" as const)),
      defaultTerms: optional(terms),
    })
    .map((p) => defined(p) as Profile),
);

/** v2 accepts it: the export schema, with the bytes an export would carry beside each annex. */
function v2Valid(inv: Invoice): boolean {
  const exported = { ...inv, annexes: inv.annexes.map((a) => ({ ...a, dataBase64: "" })) };
  return InvoiceJSONSchema.safeParse(exported).success;
}

describe("convertV2 over libraries v2 could have stored", () => {
  it("makes or reports every row, and everything it makes is valid v3", () => {
    fc.assert(
      fc.property(
        profile,
        fc.array(client, { maxLength: 3 }),
        fc.array(invoice, { maxLength: 4 }),
        fc.boolean(),
        (prof, clients, invoices, withBytes) => {
          if (prof !== undefined) expect(ProfileSchema.safeParse(prof).success).toBe(true);
          for (const c of clients) expect(V2ClientSchema.safeParse(c).success).toBe(true);
          for (const inv of invoices) expect(v2Valid(inv), JSON.stringify(inv)).toBe(true);

          // Bytes for every annex, or for none: missing bytes are a case too.
          const annexFiles = new Map<string, Map<string, AnnexFile<string>>>();
          if (withBytes) {
            for (const inv of invoices) {
              const files = new Map<string, AnnexFile<string>>();
              for (const a of inv.annexes) {
                files.set(a.id, {
                  hash: a.fileName === "a.pdf" ? "a".repeat(64) : "b".repeat(64),
                  size: a.sizeBytes,
                  bytes: a.id,
                });
              }
              annexFiles.set(inv.id, files);
            }
          }

          const out = convertV2(
            { profile: prof, clients, invoices, templates: [], annexFiles },
            OPTIONS,
          );

          const made = new Set(out.documents.map((d) => d.id));
          const skipped = new Set(
            out.report.skipped.filter((s) => s.table === "invoices").map((s) => s.id),
          );
          for (const inv of invoices)
            expect(made.has(inv.id) || skipped.has(inv.id), inv.id).toBe(true);
          const madeClients = new Set(out.clients.map((c) => c.id));
          const skippedClients = new Set(
            out.report.skipped.filter((s) => s.table === "clients").map((s) => s.id),
          );
          for (const c of clients)
            expect(madeClients.has(c.id) || skippedClients.has(c.id), c.id).toBe(true);

          for (const b of out.businesses) expect(BusinessSchema.safeParse(b).error).toBeUndefined();
          for (const c of out.clients) expect(ClientSchema.safeParse(c).error).toBeUndefined();
          for (const a of out.assets) expect(AssetSchema.safeParse(a.asset).error).toBeUndefined();
          for (const p of out.payments) {
            expect(PaymentSchema.safeParse(p).error).toBeUndefined();
            expect(made.has(p.documentId)).toBe(true);
          }
          for (const d of out.documents) {
            expect(DocumentSchema.safeParse(d).error).toBeUndefined();
            expect(amountBoundProblem(d, out.payments)).toBeUndefined();
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  // Made-or-reported holds even if everything is reported: this is the
  // oracle that says what must be made. Clean ids, quantities and rates v3
  // holds exactly, amounts far inside the bound — every such invoice
  // converts, with a payment when something was paid.
  it("makes every invoice whose ids and numbers v3 holds, and its payment", () => {
    // Prefixed, so never a reserved key (`constructor`), which v3 rightly refuses.
    const cleanId = fc.stringMatching(/^[A-Za-z0-9]{1,11}$/).map((s) => `i${s}`);
    const clean: fc.Arbitrary<Invoice> = invoice.chain(({ clientId: _client, ...inv }) =>
      fc
        .record({
          id: cleanId,
          items: fc.uniqueArray(
            fc.record({
              id: cleanId,
              title: text,
              qty: fc.integer({ min: 0, max: 1000 }),
              unitPrice: fc.integer({ min: -1e6, max: 1e6 }),
              taxPct: fc.constantFrom(0, 5.5, 20),
              annexRefs: fc.constant([] as string[]),
            }),
            { maxLength: 4, selector: (i) => i.id },
          ),
          discount: optional(
            fc.oneof(
              fc.record({ kind: fc.constant("pct" as const), value: fc.constantFrom(0, 7.5, 50) }),
              fc.record({
                kind: fc.constant("fixed" as const),
                value: fc.integer({ min: 0, max: 1e6 }),
              }),
            ),
          ),
          paid: optional(fc.integer({ min: 0, max: 1e6 })),
        })
        .map((over) => defined({ ...inv, ...over, annexes: [] }) as Invoice),
    );
    fc.assert(
      fc.property(fc.uniqueArray(clean, { maxLength: 4, selector: (i) => i.id }), (invoices) => {
        for (const inv of invoices) expect(v2Valid(inv), JSON.stringify(inv)).toBe(true);
        const out = convertV2(
          { profile: undefined, clients: [], invoices, templates: [], annexFiles: new Map() },
          OPTIONS,
        );
        expect(out.report.skipped).toEqual([]);
        expect(out.documents.map((d) => d.id)).toEqual(invoices.map((i) => i.id));
        const paid = invoices.filter((i) => (i.paid ?? 0) > 0).map((i) => i.id);
        expect(out.payments.map((p) => p.documentId)).toEqual(paid);
      }),
      { numRuns: 300 },
    );
  });
});
