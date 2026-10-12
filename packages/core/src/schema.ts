import { z } from "zod";
import { isKnownCurrency } from "./currencies";
import { DEFAULT_SLOTS } from "./defaults";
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
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const PartySchema = z.object({
  name: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  website: z.string().optional(),
});

export const ClientSchema = PartySchema.extend({
  id: z.string().min(1),
  name: z.string(),
  acronym: z.string(),
  createdAt: z.string().min(1),
});

const BankDetailsSchema = z.object({
  accountName: z.string().optional(),
  bankName: z.string().optional(),
  iban: z.string().optional(),
  rib: z.string().optional(),
  swift: z.string().optional(),
  accountNumber: z.string().optional(),
});

const InvoiceFooterSchema = z.object({
  note: z.string().optional(),
  bank: BankDetailsSchema.optional(),
  extra: z.string().optional(),
});

const TermsChoiceSchema = z.object({
  preset: z.enum(["receipt", "net15", "net30", "net45"]).optional(),
  text: z.string().optional(),
});

const DiscountSchema = z.object({
  kind: z.enum(["pct", "fixed"]),
  value: z.number().finite(),
});

const LineItemSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  description: z.string().optional(),
  qty: z.number().finite(),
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

/** An exported invoice: the domain shape with each annex's bytes as base64. */
export const InvoiceJSONSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string().min(1),
  clientId: z.string().optional(),
  status: z.enum(["draft", "final"]),
  language: z.enum(["en", "fr"]),
  currency: CurrencySchema,
  number: z.string().optional(),
  issueDate: z.string().regex(ISO_DATE).optional(),
  dueDate: z.string().regex(ISO_DATE).optional(),
  terms: TermsChoiceSchema.optional(),
  from: PartySchema,
  billTo: PartySchema,
  items: z.array(LineItemSchema),
  discount: DiscountSchema.optional(),
  paid: z.number().int().optional(),
  showTax: z.boolean().optional(),
  footer: InvoiceFooterSchema,
  slots: SlotsSchema,
  annexes: z.array(AnnexJSONSchema),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const ProfileSchema = z.object({
  from: PartySchema,
  footer: InvoiceFooterSchema,
  defaultCurrency: CurrencySchema.optional(),
  defaultLanguage: z.enum(["en", "fr"]).optional(),
  defaultTerms: TermsChoiceSchema.optional(),
});

export const TemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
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
