import { z } from "zod";
import { isKnownCurrency } from "./currencies";
import { DEFAULT_SLOTS } from "./defaults";
import { isAcronym } from "./numbering";
import {
  SCHEMA_VERSION,
  SLOT_ORDER,
  VARIANT_IDS,
  type SlotName,
  type VariantId,
} from "./types";

/**
 * Runtime validation for everything that enters the app from outside — imported
 * JSON and JSONL backups. Nothing else may cast an unknown payload into a
 * domain type: a record that typechecks by assertion but is missing `items` or
 * carries an unknown currency lands in IndexedDB and crashes the editor on the
 * next load, where the origin is no longer visible.
 *
 * Validation is strict everywhere except `slots`, which is cosmetic: an unknown
 * variant id coerces to the slot default and is reported, never rejected
 * (see docs/adr/0003).
 *
 * Optional fields are `exactOptional`: the key may be absent, but it is never
 * present with the value `undefined`. That is what the domain types say too
 * (`exactOptionalPropertyTypes` is on), so a parsed record is assignable to its
 * type without a cast, and JSON cannot carry `undefined` in the first place.
 *
 * **Every constraint here is one the editor already keeps.** A rule the editor
 * could break would reject the user's own export on the way back in, so a range
 * is only added here once the field that edits it enforces the same range.
 */

/** A real calendar date, not merely YYYY-MM-DD shaped ("2026-13-45" is not one). */
const IsoDate = z.iso.date();
const IsoDateTime = z.iso.datetime();

const PartySchema = z.object({
  name: z.string().exactOptional(),
  email: z.string().exactOptional(),
  phone: z.string().exactOptional(),
  address: z.string().exactOptional(),
  website: z.string().exactOptional(),
});

export const ClientSchema = PartySchema.extend({
  id: z.string().min(1),
  name: z.string().min(1),
  acronym: z.string().refine(isAcronym, {
    error: "Acronym must be non-empty, trimmed and upper case",
  }),
  createdAt: IsoDateTime,
});

const BankDetailsSchema = z.object({
  accountName: z.string().exactOptional(),
  bankName: z.string().exactOptional(),
  iban: z.string().exactOptional(),
  rib: z.string().exactOptional(),
  swift: z.string().exactOptional(),
  accountNumber: z.string().exactOptional(),
});

const InvoiceFooterSchema = z.object({
  note: z.string().exactOptional(),
  bank: BankDetailsSchema.exactOptional(),
  extra: z.string().exactOptional(),
});

/** A preset or the user's own wording — never both, never neither. */
const TermsChoiceSchema = z.union([
  z.strictObject({ preset: z.enum(["receipt", "net15", "net30", "net45"]) }),
  z.strictObject({ text: z.string() }),
]);

const DiscountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pct"), value: z.number().min(0).max(100) }),
  // Money: integer minor units. A negative discount would be a surcharge.
  z.object({ kind: z.literal("fixed"), value: z.number().int().min(0) }),
]);

const LineItemSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  description: z.string().exactOptional(),
  qty: z.number().finite().min(0),
  // Money is integer minor units; negative is a credit line, which is supported.
  unitPrice: z.number().int(),
  taxPct: z.number().min(0).max(100),
  annexRefs: z.array(z.string()),
});

/** An annex on the wire: its record plus its bytes (see serialization.ts). */
const AnnexJSONSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  fileName: z.string(),
  dataBase64: z.string(),
});

/**
 * Slot values stay `z.string()` here on purpose — the narrowing to `VariantId`
 * happens in `coerceSlots`, which reports what it changed. `satisfies` keeps
 * this exhaustive: adding a slot to `SLOT_ORDER` fails to compile until it is
 * listed here too.
 */
const SlotsSchema = z.object({
  header: z.string(),
  parties: z.string(),
  items: z.string(),
  totals: z.string(),
  footer: z.string(),
} satisfies Record<SlotName, z.ZodString>);

const CurrencySchema = z.string().refine(isKnownCurrency, {
  error: (issue) => `Unknown currency code: ${String(issue.input)}`,
});

function duplicates(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const id of ids) (seen.has(id) ? twice : seen).add(id);
  return [...twice];
}

/** An exported invoice: the domain shape with each annex's bytes as base64. */
export const InvoiceJSONSchema = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    id: z.string().min(1),
    clientId: z.string().exactOptional(),
    status: z.enum(["draft", "final"]),
    language: z.enum(["en", "fr"]),
    currency: CurrencySchema,
    number: z.string().exactOptional(),
    issueDate: IsoDate,
    dueDate: IsoDate.exactOptional(),
    terms: TermsChoiceSchema.exactOptional(),
    from: PartySchema,
    billTo: PartySchema,
    items: z.array(LineItemSchema),
    discount: DiscountSchema.exactOptional(),
    paid: z.number().int().min(0).exactOptional(),
    showTax: z.boolean().exactOptional(),
    footer: InvoiceFooterSchema,
    slots: SlotsSchema,
    annexes: z.array(AnnexJSONSchema),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  // What no field can say on its own: the ids inside one invoice are a closed
  // world. A repeated annex id would make "this annex's bytes" ambiguous, and a
  // citation of an annex that is not there would simply never render.
  .superRefine((invoice, ctx) => {
    for (const id of duplicates(invoice.annexes.map((a) => a.id))) {
      ctx.addIssue({ code: "custom", path: ["annexes"], message: `Duplicate annex id: ${id}` });
    }
    for (const id of duplicates(invoice.items.map((i) => i.id))) {
      ctx.addIssue({ code: "custom", path: ["items"], message: `Duplicate item id: ${id}` });
    }
    const annexIds = new Set(invoice.annexes.map((a) => a.id));
    invoice.items.forEach((item, i) => {
      for (const ref of item.annexRefs) {
        if (!annexIds.has(ref)) {
          ctx.addIssue({
            code: "custom",
            path: ["items", i, "annexRefs"],
            message: `Cites an annex this invoice does not have: ${ref}`,
          });
        }
      }
    });
  });

export const ProfileSchema = z.object({
  from: PartySchema,
  footer: InvoiceFooterSchema,
  defaultCurrency: CurrencySchema.exactOptional(),
  defaultLanguage: z.enum(["en", "fr"]).exactOptional(),
  defaultTerms: TermsChoiceSchema.exactOptional(),
});

/** A saved preset. Its slots are narrowed by `coerceSlots`, like an invoice's. */
export const TemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  slots: SlotsSchema,
});

/**
 * One line of a JSONL backup.
 *
 * The invoice arm validates only the envelope. `parseInvoiceJSON` is what
 * validates the invoice itself, and running `InvoiceJSONSchema` here as well
 * would walk every base64 annex twice.
 */
export const BackupLineSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("profile"), profile: ProfileSchema }),
  z.object({ type: z.literal("client"), client: ClientSchema }),
  z.object({ type: z.literal("template"), template: TemplateSchema }),
  z.object({ type: z.literal("invoice"), invoice: z.unknown() }),
]);

export type BackupLine = z.infer<typeof BackupLineSchema>;

/**
 * Why an exported invoice of another schema version cannot be read, or
 * `undefined` when the version is the current one (or absent, which the schema
 * reports like any other missing field).
 *
 * Checked before the schema runs: "schemaVersion: expected 2" would be
 * accurate, but it does not tell someone holding an old backup what happened.
 */
export function schemaVersionProblem(raw: unknown): string | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const version = (raw as Record<string, unknown>).schemaVersion;
  if (typeof version !== "number" || version === SCHEMA_VERSION) return undefined;
  return version < SCHEMA_VERSION
    ? `Unsupported invoice format (schemaVersion ${version}). This build reads ` +
        `schemaVersion ${SCHEMA_VERSION} only; older exports are not converted.`
    : `Unsupported invoice format (schemaVersion ${version}), which is newer than ` +
        `this build understands (schemaVersion ${SCHEMA_VERSION}).`;
}

const VARIANT_SET: ReadonlySet<string> = new Set(VARIANT_IDS);

/**
 * Narrow raw slot values to the known variants, replacing anything unrecognised
 * with the slot's default and naming the slots that were changed. A variant id
 * is cosmetic: dropping a whole invoice because one is unknown would lose real
 * data, and rendering nothing for that slot would silently produce an invoice
 * with no items table.
 */
export function coerceSlots(raw: Record<SlotName, string>): {
  slots: Record<SlotName, VariantId>;
  coerced: SlotName[];
} {
  const slots = {} as Record<SlotName, VariantId>;
  const coerced: SlotName[] = [];
  for (const slot of SLOT_ORDER) {
    const value = raw[slot];
    if (VARIANT_SET.has(value)) {
      slots[slot] = value as VariantId;
    } else {
      slots[slot] = DEFAULT_SLOTS[slot];
      coerced.push(slot);
    }
  }
  return { slots, coerced };
}

/** Compact, human-readable issue list: `items.0.qty: expected number`. */
export function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((i) => {
      const path = i.path.join(".");
      return path ? `${path}: ${i.message}` : i.message;
    })
    .join("; ");
}
