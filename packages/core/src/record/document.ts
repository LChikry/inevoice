import { z } from "zod";
import { DesignIdSchema, type DesignId } from "../design/design";
import { ClockStampSchema, type ClockStamp } from "../operations/hlc";
import { CurrencyCodeSchema, type CurrencyCode } from "./currency";
import {
  AnnexSchema,
  cellValueProblem,
  ColumnDefinitionSchema,
  DiscountSchema,
  LineSchema,
  type Annex,
  type ColumnDefinition,
  type Discount,
  type Line,
} from "./line";
import {
  ClientSnapshotSchema,
  DraftBankAccountSchema,
  PartySnapshotSchema,
  type BankAccount,
  type ClientSnapshot,
  type PartySnapshot,
} from "./party";
import { reportDuplicates } from "./refine";
import {
  IdSchema,
  IsoDateSchema,
  IsoDateTimeSchema,
  LanguageSchema,
  PaperSizeSchema,
  type Id,
  type IsoDate,
  type IsoDateTime,
  type Language,
  type PaperSize,
} from "./scalars";
import { TermsSchema, type Terms } from "./terms";
import { amountBoundProblem } from "./totals";

/**
 * A **document**: an invoice or a credit note — the business facts of what was
 * billed (the record), shaped after EN 16931 so a jurisdiction's structured
 * format can be produced from it. Everything it needs to render is on it,
 * except asset bytes and the design (a reference); nothing about the parties
 * is resolved by reference, so a document moved to another machine renders
 * the same without its business or clients.
 *
 * Two splits are made impossible to get wrong, in the type and in the schema:
 *
 * - **Draft or issued.** A draft has no number — numbers are assigned when a
 *   document is issued (`ACME-26-0001`), never before, so a deleted draft can
 *   never leave a gap or have its number reused. An issued document always has
 *   one, with the series, fiscal year and sequence it was allocated from. Only
 *   a draft can be deleted (`deletedAt`, a tombstone); an issued document is
 *   never deleted, and is corrected by a credit note.
 * - **Invoice or credit note.** A credit note names the issued invoice it
 *   corrects (`creditFor`); an invoice cannot.
 *
 * **What the schema checks, and what it leaves to issuing.** Both schemas
 * check structure and the rules that hold for every document, draft or
 * issued: closed code lists, real dates, integer amounts within bounds,
 * unique ids, citations of annexes that exist, custom cells of their
 * column's type, credit notes not crediting themselves. A draft may otherwise
 * be as incomplete as a page mid-edit — no buyer, an untitled line, no due
 * date — because a constraint is only added once the editor can no longer
 * produce data that breaks it. Completeness is not added for issued documents
 * either: what a document must contain to be issued depends on the
 * jurisdiction (EN 16931 needs both parties' names and countries and a title
 * on every line; a US invoice needs none of these), so it is checked by
 * issuing under the active rules (task M2), not by this schema.
 */
interface DocumentFields {
  id: Id;
  /** The issuing business, whose numbering an issued document was allocated from. */
  businessId: Id;
  /** The business as it was when the document was made (EN 16931 BG-4). */
  seller: PartySnapshot;
  /** The client billed (BG-7). Absent: no client yet. */
  buyer?: ClientSnapshot;
  /** BT-2. */
  issueDate: IsoDate;
  /** BT-9. */
  dueDate?: IsoDate;
  /** BT-5. Every amount on the document is in its minor units. */
  currency: CurrencyCode;
  /** The language of the fixed labels. Never applied to the user's own text. */
  language: Language;
  terms?: Terms;
  /** Custom column definitions; each line's `custom` cells are typed by them. */
  columns: ColumnDefinition[];
  lines: Line[];
  discount?: Discount;
  /**
   * The account to pay into (BG-17), copied from the business. Checked at
   * draft strength here, like the parties: issuing applies the saved-account
   * rules. Absent: none printed.
   */
  paymentAccount?: BankAccount;
  /** A note to the buyer (BT-22). */
  notes?: string;
  /**
   * The thank-you line, in three states: absent → the localised default
   * prints; `""` → the user removed the line; any other text → that text.
   * `""` is not "empty": normalising it away would silently restore the line.
   */
  thankYou?: string;
  /** Free text at the foot of the page (legal mentions, a reminder). */
  footerText?: string;
  /**
   * Show the Tax column and line even while every rate is 0. Absent: they show
   * only when some rate is not 0.
   */
  showTax?: true;
  /** In order: an annex's letter is its position. */
  annexes: Annex[];
  /** The design the document is shown in — a reference, unlike the parties. */
  designId: DesignId;
  paperSize: PaperSize;
  createdAt: IsoDateTime;
  /**
   * The clock stamp of its last change (see `Business.lastChange`); for an
   * issued document, the change that issued it.
   */
  lastChange: ClockStamp;
  /** Where the document came from, when it was not made in v3. */
  provenance?: Provenance;
}

/**
 * A document converted from a v2 invoice — by the migration of a v2 database
 * (task M3) or an import of a v2 export (M5) — keeps what v2 said of it that
 * v3 has no field for.
 *
 * v2 numbered drafts and called an invoice "final" when it was sent; v3
 * numbers a document only when it issues it, and a v2 invoice cannot become
 * an issued one (it has no stored PDF and no issued record). So it becomes a
 * draft, and its v2 number and status are kept here: the number the client
 * was sent is not lost, and the views can say the invoice went out.
 *
 * **`number` is never a v3 number.** It is free text as it was typed —
 * `AI-001`, or anything v2 took — and nothing reads it as one: issuing (M2)
 * allocates from the series and never from here, and the uniqueness of
 * numbers does not look at it, so two converted drafts may carry the same.
 */
export interface Provenance {
  from: "v2";
  /** The v2 invoice's number, as typed. Absent: it had none. */
  number?: string;
  /** "final" was v2's soft lock for an invoice that was sent. */
  status: "draft" | "final";
}

export const ProvenanceSchema = z.strictObject({
  from: z.literal("v2"),
  number: z.string().exactOptional(),
  status: z.enum(["draft", "final"]),
});

/** The issued invoice a credit note corrects (EN 16931 BG-3: BT-25, BT-26). */
export interface CreditReference {
  documentId: Id;
  number: DocumentNumber;
  issueDate: IsoDate;
}

type KindFields =
  | { kind: "invoice"; creditFor?: never }
  | { kind: "creditNote"; creditFor: CreditReference };

type DraftFields = {
  status: "draft";
  number?: never;
  series?: never;
  fiscalYear?: never;
  sequence?: never;
  /**
   * Set when the draft is deleted. The record stays as a tombstone, so that a
   * device syncing later learns of the deletion instead of restoring the draft.
   */
  deletedAt?: IsoDateTime;
};

type IssuedFields = {
  status: "issued";
  /** BT-1. */
  number: DocumentNumber;
  /** The id of the business's series it was numbered in. */
  series: Id;
  /** The calendar year its fiscal year starts in. */
  fiscalYear: number;
  /** Its place in the series for that fiscal year, from 1. */
  sequence: number;
  deletedAt?: never;
};

export type DraftDocument = DocumentFields & KindFields & DraftFields;
export type IssuedDocument = DocumentFields & KindFields & IssuedFields;
export type Document = DraftDocument | IssuedDocument;

/**
 * An issued document's number: 1–16 of `A–Z 0–9 -` — the strictest limits
 * found among the target jurisdictions (India's GST rule 46(b), whose portal
 * also upper-cases numbers), so one number is valid everywhere.
 *
 * Read strictly: `-` only separates. A number starts and ends with a letter or
 * digit and never has two hyphens in a row, so `-`, `ACME-` and `ACME--1` are
 * refused. Decision 4 limits only the alphabet; the stricter reading costs no
 * real number and keeps every number readable aloud.
 */
export type DocumentNumber = string;
export const DocumentNumberSchema = z
  .string()
  .max(16, { error: "A document number is at most 16 characters" })
  .regex(/^[A-Z0-9]+(-[A-Z0-9]+)*$/, {
    error: "A document number is A–Z and 0–9, with single hyphens between them",
  });

const CreditReferenceSchema = z.strictObject({
  documentId: IdSchema,
  number: DocumentNumberSchema,
  issueDate: IsoDateSchema,
});

const documentShape = {
  id: IdSchema,
  businessId: IdSchema,
  seller: PartySnapshotSchema,
  buyer: ClientSnapshotSchema.exactOptional(),
  issueDate: IsoDateSchema,
  dueDate: IsoDateSchema.exactOptional(),
  currency: CurrencyCodeSchema,
  language: LanguageSchema,
  terms: TermsSchema.exactOptional(),
  columns: z.array(ColumnDefinitionSchema),
  lines: z.array(LineSchema),
  discount: DiscountSchema.exactOptional(),
  paymentAccount: DraftBankAccountSchema.exactOptional(),
  notes: z.string().exactOptional(),
  thankYou: z.string().exactOptional(),
  footerText: z.string().exactOptional(),
  showTax: z.literal(true).exactOptional(),
  annexes: z.array(AnnexSchema),
  designId: DesignIdSchema,
  paperSize: PaperSizeSchema,
  createdAt: IsoDateTimeSchema,
  lastChange: ClockStampSchema,
  provenance: ProvenanceSchema.exactOptional(),
};

const invoiceShape = { kind: z.literal("invoice") };
const creditNoteShape = { kind: z.literal("creditNote"), creditFor: CreditReferenceSchema };
const draftShape = { status: z.literal("draft"), deletedAt: IsoDateTimeSchema.exactOptional() };
const issuedShape = {
  status: z.literal("issued"),
  number: DocumentNumberSchema,
  series: IdSchema,
  fiscalYear: z.int().min(1000).max(9999),
  sequence: z.int().min(1).max(999_999_999),
};

/**
 * The rules no single field can check: ids inside one document are a closed
 * world, citations point at annexes that are attached, custom cells match
 * their column, and every amount the totals produce is exactly representable.
 */
function documentRules(doc: Document, ctx: z.RefinementCtx): void {
  const dup = (what: string) => (id: string) => `Duplicate ${what} id: ${id}`;
  reportDuplicates(ctx, ["lines"], doc.lines, (l) => l.id, dup("line"));
  reportDuplicates(ctx, ["columns"], doc.columns, (c) => c.id, dup("column"));
  reportDuplicates(ctx, ["annexes"], doc.annexes, (a) => a.id, dup("annex"));

  const attached = new Set(doc.annexes.map((a) => a.id));
  const columns = new Map(doc.columns.map((c) => [c.id, c]));
  doc.lines.forEach((line, i) => {
    line.citations.forEach((annexId, j) => {
      if (!attached.has(annexId)) {
        const message = `Cites an annex the document does not list: ${annexId}`;
        ctx.addIssue({ code: "custom", path: ["lines", i, "citations", j], message });
      }
    });
    reportDuplicates(
      ctx,
      ["lines", i, "citations"],
      line.citations,
      (annexId) => annexId,
      (annexId) => `Cites the same annex twice: ${annexId}`,
    );
    for (const [columnId, value] of Object.entries(line.custom)) {
      const column = columns.get(columnId);
      const message =
        column === undefined
          ? `No column with id ${columnId}`
          : cellValueProblem(column.type, value);
      if (message !== undefined) {
        ctx.addIssue({ code: "custom", path: ["lines", i, "custom", columnId], message });
      }
    }
  });

  if (doc.kind === "creditNote" && doc.creditFor.documentId === doc.id) {
    const message = "A credit note cannot correct itself";
    ctx.addIssue({ code: "custom", path: ["creditFor", "documentId"], message });
  }

  // Payments are records of their own, so the paid amount and the balance are
  // bounded where payments are written (the engine checks
  // `amountBoundProblem(document, payments)`); here, everything else.
  const tooLarge = amountBoundProblem(doc, []);
  if (tooLarge) ctx.addIssue({ code: "custom", ...tooLarge });
}

export const DraftDocumentSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({ ...documentShape, ...draftShape, ...invoiceShape }),
    z.strictObject({ ...documentShape, ...draftShape, ...creditNoteShape }),
  ])
  .superRefine(documentRules);

export const IssuedDocumentSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({ ...documentShape, ...issuedShape, ...invoiceShape }),
    z.strictObject({ ...documentShape, ...issuedShape, ...creditNoteShape }),
  ])
  .superRefine(documentRules);

/** Any document, draft or issued. */
export const DocumentSchema = z.discriminatedUnion("status", [
  DraftDocumentSchema,
  IssuedDocumentSchema,
]);
