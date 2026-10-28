import { z } from "zod";
import { CountryCodeSchema, type CountryCode } from "./country";
import { IdSchema, NonBlankSchema, type Id } from "./scalars";
import { NAMED_TAX_ID_SCHEMES, type TaxIdScheme } from "./tax";

/**
 * The pieces a party is made of — address, contact, tax identifiers, bank
 * account — each in two strengths:
 *
 * - **Saved** (on a business or a client record): text is not blank, and a
 *   contact has a way to reach someone. A business's bank accounts and every
 *   party's completeness are not checked here (task M3, below).
 * - **Draft** (a party snapshot or a payment account on a document): whatever
 *   the page can hold while someone is typing — a buyer with no name yet, an
 *   address with no country, a tax identifier whose value is still empty, an
 *   IBAN half typed or pasted with spaces (the editor normalises it on blur). A schema constraint
 *   is added only once the editor can no longer produce data that breaks it;
 *   otherwise a user could not re-import their own export. Whether a document
 *   may be *issued* with an incomplete party is a jurisdiction's rule (EN 16931
 *   requires both names and both countries; a US invoice requires none), so it
 *   is checked at issue, not here.
 *
 * Structure is never relaxed: closed code lists, unknown keys and wrong types
 * are refused at both strengths, because no editor produces them.
 *
 * Saved strength was stricter until task M3, whose migration converts what
 * the v2 editor saved — and it saved an address as free text with no country,
 * a profile with no name, an email field holding whatever was typed, an IBAN
 * with spaces. A conversion may neither invent a country nor drop a field,
 * so those rules moved to where they are needed: an address's country and
 * the parties' names to issuing (M2, under the active jurisdiction), a bank
 * account's identifiers to issuing too (`BankAccountSchema`), the number of
 * address lines to the export that folds them (C2), an email's form to
 * whatever sends mail to it.
 */

/** A postal address on a saved record. */
export interface Address {
  /**
   * Street lines, in order, as many as were typed. EN 16931 has three
   * (BT-35, BT-36, BT-162; BT-50, BT-51, BT-163): an export folds the rest.
   */
  lines: string[];
  city?: string;
  postalCode?: string;
  /** Region, state or province, as written (EN 16931 keeps it free text). */
  subdivision?: string;
  /** Absent: not known yet. Issuing under rules that need it asks for it. */
  country?: CountryCode;
}

/** A postal address on a document draft: anything may still be missing, or blank. */
export type DraftAddress = Address;

export const AddressSchema = z.strictObject({
  lines: z.array(NonBlankSchema),
  city: NonBlankSchema.exactOptional(),
  postalCode: NonBlankSchema.exactOptional(),
  subdivision: NonBlankSchema.exactOptional(),
  country: CountryCodeSchema.exactOptional(),
});

export const DraftAddressSchema = z.strictObject({
  lines: z.array(z.string()),
  city: z.string().exactOptional(),
  postalCode: z.string().exactOptional(),
  subdivision: z.string().exactOptional(),
  country: CountryCodeSchema.exactOptional(),
});

/** A contact point (EN 16931 BG-6 / BG-9). */
export interface Contact {
  name?: string;
  email?: string;
  phone?: string;
}

// The email is the text that was typed, not checked as an address (see the
// note on strengths above): v2's forms took anything, and so does a page.
export const contactShape = {
  name: NonBlankSchema.exactOptional(),
  email: NonBlankSchema.exactOptional(),
  phone: NonBlankSchema.exactOptional(),
};

/** A saved contact is a way to reach someone, so it has at least one. */
export function reachable<T extends z.ZodType<Contact>>(schema: T) {
  return schema.refine(
    (c) => c.name !== undefined || c.email !== undefined || c.phone !== undefined,
    { error: "A contact needs a name, an email or a phone number" },
  );
}

export const ContactSchema = reachable(z.strictObject(contactShape));

export const DraftContactSchema = z.strictObject({
  name: z.string().exactOptional(),
  email: z.string().exactOptional(),
  phone: z.string().exactOptional(),
});

/**
 * A tax or registration identifier. The scheme says what it is and which
 * EN 16931 term it fills (`TAX_ID_SCHEMES`); `other` names itself.
 */
export type TaxId =
  | { scheme: Exclude<TaxIdScheme, "other">; value: string }
  | { scheme: "other"; label: string; value: string };

function taxIdSchema(text: z.ZodType<string>) {
  return z.discriminatedUnion("scheme", [
    z.strictObject({ scheme: z.enum(NAMED_TAX_ID_SCHEMES), value: text }),
    z.strictObject({ scheme: z.literal("other"), label: text, value: text }),
  ]);
}

export const TaxIdSchema = taxIdSchema(NonBlankSchema);
export const DraftTaxIdSchema = taxIdSchema(z.string());

/** A saved party's identifiers: the same one is never listed twice. */
export const TaxIdListSchema = z.array(TaxIdSchema).superRefine((ids, ctx) => {
  const seen = new Set<string>();
  ids.forEach((id, i) => {
    // An `other` identifier is named by its label: "Capital 1" and "RCS 1" differ.
    const label = id.scheme === "other" ? id.label : "";
    const key = `${id.scheme}\u0000${label}\u0000${id.value}`;
    if (seen.has(key)) {
      const message = `Listed twice: ${id.scheme} ${id.value}`;
      ctx.addIssue({ code: "custom", path: [i], message });
    }
    seen.add(key);
  });
});

/**
 * A bank account to be paid into (EN 16931 BG-17). Several identifiers may be
 * printed at once — a Moroccan account is often shown as both its RIB and its
 * IBAN — but at least one must exist, because it is what the payer types
 * (BT-84). IBAN and BIC are stored in their compact upper-case form; the form
 * that edits them normalises what the user pastes.
 */
export interface BankAccount {
  id: Id;
  /** Account holder (BT-85). */
  holder: string;
  bankName?: string;
  iban?: string;
  /** BIC / SWIFT code (BT-86). */
  bic?: string;
  /** Morocco's relevé d'identité bancaire: 24 digits. */
  rib?: string;
  /** A domestic account number, where there is no IBAN. */
  accountNumber?: string;
  /** The domestic routing code that goes with it: a US ABA number, a UK sort code. */
  routingCode?: string;
}

/** ISO 13616 mod-97 check: the IBAN rotated, letters as numbers, is ≡ 1 (mod 97). */
function ibanCheckDigitsOk(iban: string): boolean {
  const rotated = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rotated) {
    const value = ch >= "A" ? ch.charCodeAt(0) - 55 : ch.charCodeAt(0) - 48;
    remainder = (remainder * (value >= 10 ? 100 : 10) + value) % 97;
  }
  return remainder === 1;
}

const IbanSchema = z
  .string()
  .regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/, {
    error: "IBAN must be 15–34 letters and digits, upper case, no spaces",
  })
  .refine(ibanCheckDigitsOk, { error: "IBAN check digits do not match" });

const BicSchema = z.string().regex(/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/, {
  error: "BIC must be 8 or 11 letters and digits, upper case",
});

export const BankAccountSchema = z
  .strictObject({
    id: IdSchema,
    holder: NonBlankSchema,
    bankName: NonBlankSchema.exactOptional(),
    iban: IbanSchema.exactOptional(),
    bic: BicSchema.exactOptional(),
    rib: z.string().regex(/^[0-9]{24}$/, { error: "RIB must be 24 digits" }).exactOptional(),
    accountNumber: NonBlankSchema.exactOptional(),
    routingCode: NonBlankSchema.exactOptional(),
  })
  .refine((a) => a.iban !== undefined || a.rib !== undefined || a.accountNumber !== undefined, {
    error: "A bank account needs an IBAN, a RIB or an account number",
  });

/**
 * A bank account as a document holds it: copied from the business, then shown
 * on the page, where it can be edited like any other text. Draft strength, as
 * above; `BankAccountSchema` is what issuing applies to it (task M2).
 */
export const DraftBankAccountSchema = z.strictObject({
  id: IdSchema,
  holder: z.string(),
  bankName: z.string().exactOptional(),
  iban: z.string().exactOptional(),
  bic: z.string().exactOptional(),
  rib: z.string().exactOptional(),
  accountNumber: z.string().exactOptional(),
  routingCode: z.string().exactOptional(),
});

/**
 * A party as a document holds it: **copied** from the business (the seller) or
 * the client (the buyer) when the document is made, then the document's own.
 * Editing the business or the client later never rewrites it — a document is
 * a record of what was sent.
 */
export interface PartySnapshot {
  /** Legal name: BT-27 (seller), BT-44 (buyer). */
  name: string;
  /** Trading name, when it differs: BT-28, BT-45. */
  displayName?: string;
  address: DraftAddress;
  taxIds: TaxId[];
  contact?: Contact;
  website?: string;
}

const partySnapshotShape = {
  name: z.string(),
  displayName: z.string().exactOptional(),
  address: DraftAddressSchema,
  taxIds: z.array(DraftTaxIdSchema),
  contact: DraftContactSchema.exactOptional(),
  website: z.string().exactOptional(),
};

export const PartySnapshotSchema = z.strictObject(partySnapshotShape);

/**
 * The buyer on a document. `clientId` links it to the saved client it was
 * copied from — the link that groups documents by client on Home; absent, the
 * document is Unregistered. The link lives inside the snapshot so that a
 * document can never point at a client without holding that client's details.
 */
export interface ClientSnapshot extends PartySnapshot {
  clientId?: Id;
}

export const ClientSnapshotSchema = z.strictObject({
  ...partySnapshotShape,
  clientId: IdSchema.exactOptional(),
});
