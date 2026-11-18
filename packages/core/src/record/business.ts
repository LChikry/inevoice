import { z } from "zod";
import { AssetHashSchema, type AssetHash } from "../assets/asset";
import { DesignIdSchema, type DesignId } from "../design/design";
import { ClockStampSchema, type ClockStamp } from "../operations/hlc";
import { CurrencyCodeSchema, type CurrencyCode } from "./currency";
import {
  AddressSchema,
  ContactSchema,
  DraftBankAccountSchema,
  TaxIdListSchema,
  type Address,
  type BankAccount,
  type Contact,
  type PartySnapshot,
  type TaxId,
} from "./party";
import { describeIssues, reportDuplicates } from "./refine";
import {
  DocumentKindSchema,
  IdSchema,
  IsoDateTimeSchema,
  LanguageSchema,
  NonBlankSchema,
  PaperSizeSchema,
  type DocumentKind,
  type Id,
  type IsoDateTime,
  type Language,
  type PaperSize,
} from "./scalars";
import { TermsSchema, type Terms } from "./terms";
import { PAYMENT_LINK_MAX } from "./document";
import { LineTaxSchema, type LineTax } from "./line";

/** See `Business.issueRules`. */
export const ISSUE_RULES = ["en16931", "basic"] as const;
export type IssueRules = (typeof ISSUE_RULES)[number];

/**
 * A **business**: the user's own legal entity, the issuer of documents. A user
 * may have more than one. Every document belongs to one business, which owns
 * the numbering it is issued under.
 *
 * Its details are the source a document's seller is copied from
 * (`sellerSnapshot`); editing them later changes new documents only.
 */
export interface Business {
  id: Id;
  /**
   * The registered name (EN 16931 BT-27). May be blank until the business
   * issues: the record is saved as it is typed, from the first keystroke.
   */
  legalName: string;
  /** The name it trades under, when that differs (BT-28). Absent: the legal name is used. */
  displayName?: string;
  address: Address;
  taxIds: TaxId[];
  contact?: Contact;
  website?: string;
  /**
   * The business's logo and signature, by asset hash: every design prints
   * them where it has a logo or a signature block, so a design — a starter
   * too — shows the user's own. A document's page reads them live; issuing
   * freezes them into the issued document's design (DS3).
   */
  logo?: AssetHash;
  signature?: AssetHash;
  /**
   * Held as typed — an IBAN with spaces, a BIC in lower case — like a
   * document's payment account, which is copied from one of these. Issuing
   * applies `BankAccountSchema` to the account a document prints (M2).
   */
  bankAccounts: BankAccount[];
  defaults: BusinessDefaults;
  /** The day each fiscal year starts on. Series restart on it. */
  fiscalYearStart: MonthDay;
  numbering: NumberingConfig;
  /**
   * The rules its documents are issued under (`checkIssue`): `en16931`, the
   * EU model, or `basic`, a number and a line. Absent: `en16931`. A
   * jurisdiction pack replaces this (task C1).
   */
  issueRules?: IssueRules;
  createdAt: IsoDateTime;
  /**
   * The clock stamp of its last change, which last-writer-wins compares. There
   * is no separate `updatedAt`: the stamp's `hlc.ms` is the time of the last
   * change (the wall clock of the device that made it, to within the
   * clock-drift bound), and a second field would be a second truth to keep in
   * step.
   */
  lastChange: ClockStamp;
  /**
   * Set when the business is deleted. The record stays, as a tombstone, so
   * that a device syncing later learns of the deletion instead of bringing it
   * back. (Whether a business that issued documents can be deleted is
   * issuing's rule; its issued documents never are.)
   */
  deletedAt?: IsoDateTime;
}

/** What a new document starts with. */
export interface BusinessDefaults {
  currency: CurrencyCode;
  language: Language;
  /** Absent: new documents start with no terms. */
  terms?: Terms;
  designId: DesignId;
  paperSize: PaperSize;
  /** The account new documents print, one of `bankAccounts`. Absent: none is printed. */
  bankAccountId?: Id;
  /** The thank-you line new documents start with, in its three states (`Document.thankYou`). */
  thankYou?: string;
  /** The footer text new documents start with (legal mentions, a reminder). */
  footerText?: string;
  /** The payment link new documents start with (a PayPal.me or Stripe link), printed as a QR. */
  paymentLink?: string;
  /**
   * The VAT category and rate a new line starts with, when the document has
   * no line to copy them from. Absent: standard rate at 0 %, which issuing
   * under EN 16931 asks the user to settle.
   */
  lineTax?: LineTax;
}

/** A day of the year with no year: `{ month: 4, day: 1 }` is 1 April. */
export interface MonthDay {
  month: number;
  day: number;
}

/**
 * Where numbering is configured. Only the shape lives here: validating a
 * template against the number limits and allocating numbers is issuing's job
 * (task M2).
 */
export interface NumberingConfig {
  /**
   * The business's prefix in every number: `ACME` in `ACME-26-0001`. Absent:
   * not chosen yet, and issuing asks for it.
   */
  code?: string;
  series: Series[];
}

/**
 * One continuous sequence of numbers, per fiscal year. A business has one
 * series per kind of document unless it has a reason for another (a second
 * device issuing offline, a separate activity), told apart by a letter:
 * `ACME-26B-0001`; credit notes' default is `CN`.
 */
export interface Series {
  id: Id;
  kind: DocumentKind;
  letter?: string;
  /** e.g. `{CODE}-{YY}{SERIES}-{SEQ:4}`. Its syntax and limits are checked at issue. */
  template: string;
}

// Last day of each month in a year that is not a leap year. A fiscal year
// cannot start on 29 February: most years have no such day.
const LAST_DAY = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export const MonthDaySchema = z
  .strictObject({ month: z.int().min(1).max(12), day: z.int().min(1).max(31) })
  .refine((d) => d.day <= LAST_DAY[d.month - 1]!, {
    error: "Not a day every year has (29 February, 31 April…)",
    path: ["day"],
  });

// An invoice number uses only A–Z, 0–9 and "-" (decision 4); the hyphens are
// the template's separators, so the parts it is built from have none.
const NumberPartSchema = (max: number, what: string) =>
  z.string().regex(new RegExp(`^[A-Z0-9]{1,${max}}$`), {
    error: `${what} must be 1–${max} of A–Z and 0–9`,
  });

const SeriesSchema = z.strictObject({
  id: IdSchema,
  kind: DocumentKindSchema,
  letter: z
    .string()
    .regex(/^[A-Z]{1,2}$/, { error: "A series letter is one or two of A–Z" })
    .exactOptional(),
  template: NonBlankSchema,
});

const NumberingConfigSchema = z
  .strictObject({
    code: NumberPartSchema(16, "The numbering code").exactOptional(),
    series: z.array(SeriesSchema),
  })
  .superRefine((n, ctx) => {
    reportDuplicates(ctx, ["series"], n.series, (s) => s.id, (id) => `Duplicate series id: ${id}`);
    reportDuplicates(
      ctx,
      ["series"],
      n.series,
      (s) => `${s.kind} ${s.letter ?? ""}`,
      (k) => `Two series for the same kind and letter: ${k.trim()}`,
    );
  });

const BusinessDefaultsSchema = z.strictObject({
  currency: CurrencyCodeSchema,
  language: LanguageSchema,
  terms: TermsSchema.exactOptional(),
  designId: DesignIdSchema,
  paperSize: PaperSizeSchema,
  bankAccountId: IdSchema.exactOptional(),
  thankYou: z.string().exactOptional(),
  footerText: z.string().exactOptional(),
  paymentLink: z.string().max(PAYMENT_LINK_MAX).exactOptional(),
  lineTax: LineTaxSchema.exactOptional(),
});

export const BusinessSchema = z
  .strictObject({
    id: IdSchema,
    legalName: z.string(),
    displayName: NonBlankSchema.exactOptional(),
    address: AddressSchema,
    taxIds: TaxIdListSchema,
    contact: ContactSchema.exactOptional(),
    website: NonBlankSchema.exactOptional(),
    logo: AssetHashSchema.exactOptional(),
    signature: AssetHashSchema.exactOptional(),
    bankAccounts: z.array(DraftBankAccountSchema),
    defaults: BusinessDefaultsSchema,
    fiscalYearStart: MonthDaySchema,
    numbering: NumberingConfigSchema,
    issueRules: z.enum(ISSUE_RULES).exactOptional(),
    createdAt: IsoDateTimeSchema,
    lastChange: ClockStampSchema,
    deletedAt: IsoDateTimeSchema.exactOptional(),
  })
  .superRefine((b, ctx) => {
    reportDuplicates(
      ctx,
      ["bankAccounts"],
      b.bankAccounts,
      (a) => a.id,
      (id) => `Duplicate bank account id: ${id}`,
    );
    const accountId = b.defaults.bankAccountId;
    if (accountId !== undefined && !b.bankAccounts.some((a) => a.id === accountId)) {
      ctx.addIssue({
        code: "custom",
        path: ["defaults", "bankAccountId"],
        message: `No bank account with id ${accountId}`,
      });
    }
  });

/**
 * The business as a new document's seller — a detached copy of its party
 * details — or why there is none.
 *
 * The business is parsed first: the parsed value is a fresh copy, so nothing
 * in the snapshot is shared with the record. A business the schema refuses
 * gets no snapshot and the reason, rather than an empty seller or a copy of
 * whatever fields are there: storage never holds such a record, so one is a
 * defect to surface, and copying it would put unchecked data on a document.
 */
export function sellerSnapshot(
  business: Business,
): { ok: true; snapshot: PartySnapshot } | { ok: false; error: string } {
  const parsed = BusinessSchema.safeParse(business);
  if (!parsed.success) return { ok: false, error: describeIssues(parsed.error) };
  const b = parsed.data;
  const snapshot: PartySnapshot = {
    name: b.legalName,
    ...(b.displayName !== undefined ? { displayName: b.displayName } : {}),
    address: b.address,
    taxIds: b.taxIds,
    ...(b.contact !== undefined ? { contact: b.contact } : {}),
    ...(b.website !== undefined ? { website: b.website } : {}),
  };
  return { ok: true, snapshot };
}
