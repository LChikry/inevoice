import {
  IdSchema,
  type Business,
  type Client,
  type Document,
  type DocumentTotals,
  type IssueProblem,
  type Payment,
} from "@inevoice/core";
import { z } from "zod";

/**
 * The **queries**: what a view can ask of the engine. A query is a
 * subscription — the view gets its result now and again whenever it
 * changes, never by polling — and a result is plain data, the same over a
 * worker port or an IPC one.
 */
export const QuerySchema = z.discriminatedUnion("type", [
  /**
   * Every live business and client, and how many documents each client has:
   * small, and unchanged while a document is edited — every screen reads it.
   */
  z.strictObject({ type: z.literal("directory") }),
  /** Every document's summary: the register (Home). Large with a long history: only Home asks for it. */
  z.strictObject({ type: z.literal("register") }),
  /** One document with its totals and payments; `null` when there is none. */
  z.strictObject({ type: z.literal("document"), id: IdSchema }),
  /** What issuing this draft would do: its number, or what stops it. */
  z.strictObject({ type: z.literal("issuePreview"), id: IdSchema }),
  /** Whether the asking view can undo or redo, and what. */
  z.strictObject({ type: z.literal("history") }),
]);
export type Query = z.infer<typeof QuerySchema>;

/** A document as a list shows it: no lines, its totals computed. */
export interface DocumentSummary {
  id: string;
  kind: Document["kind"];
  status: Document["status"];
  number?: string;
  businessId: string;
  clientId?: string;
  buyerName: string;
  issueDate: string;
  dueDate?: string;
  currency: string;
  lineCount: number;
  /** The first line's title: what a draft is about, before it has a number. */
  firstLine?: string;
  total: number;
  paid: number;
  balanceDue: number;
  /** For a credit note: the number of the invoice it corrects. */
  credits?: string;
  createdAt: string;
  /** The time of its last change (its clock stamp's), ms. */
  changedAt: number;
}

export interface Directory {
  businesses: Business[];
  clients: Client[];
  /** Live documents (drafts, issued) per client id; a client with none is not listed. */
  documentCounts: Record<string, number>;
}

export interface Register {
  documents: DocumentSummary[];
}

export interface DocumentView {
  document: Document;
  totals: DocumentTotals;
  payments: Payment[];
  /** For an issued document: the hash of the PDF that was sent. */
  issuedPdf?: string;
}

export type IssuePreview =
  | { ok: true; number: string; warnings: IssueProblem[] }
  | { ok: false; errors: IssueProblem[] };

export interface History {
  canUndo: boolean;
  canRedo: boolean;
  /** What undo would undo, as a view can name it ("Edit line"). */
  undoLabel?: string;
  redoLabel?: string;
}

export type QueryResult<Q extends Query> = Q extends { type: "directory" }
  ? Directory
  : Q extends { type: "register" }
    ? Register
    : Q extends { type: "document" }
    ? DocumentView | null
    : Q extends { type: "issuePreview" }
      ? IssuePreview | null
      : Q extends { type: "history" }
        ? History
        : never;
