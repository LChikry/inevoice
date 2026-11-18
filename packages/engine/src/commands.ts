import {
  AddressSchema,
  AnnexSchema,
  contactShape,
  CurrencyCodeSchema,
  LanguageSchema,
  reachable,
  TaxIdListSchema,
  COLUMN_TYPES,
  ColumnDefinitionSchema,
  IdSchema,
  MAX_FORMULA,
  IsoDateSchema,
  MEDIA_TYPES,
  NonBlankSchema,
  QuantitySchema,
  RESERVED_KEYS,
  TermsSchema,
} from "@inevoice/core";
import { z } from "zod";

/**
 * The **commands**: one per user intention, the only way anything changes.
 * Each is validated where it enters the engine (it crosses a worker or IPC
 * boundary), applied to the in-memory records, written to storage in one
 * changeset with its operation, and undoable.
 */

/**
 * A step of a path into a record. A string key or an array index — or
 * `{ id }`, the item of an array whose `id` it is, so an edit names "line
 * l3's title" rather than "line 2's", which another tab inserting a line
 * would shift.
 */
const PathStepSchema = z.union([
  z.string().refine((k) => !RESERVED_KEYS.has(k), { error: "Not a key a path may contain" }),
  z.int().min(0),
  z.strictObject({ id: IdSchema }),
]);
export type PathStep = z.infer<typeof PathStepSchema>;

/**
 * Set the value at `path`, or remove the key when `value` is absent. The
 * record that results is parsed by its schema before anything is written:
 * whatever the path, a set can only make a record the model accepts.
 */
const SetSchema = z.strictObject({
  op: z.literal("set"),
  path: z.array(PathStepSchema).min(1),
  value: z.json().optional(),
});
export type SetEdit = z.infer<typeof SetSchema>;

const NewLineSchema = z
  .strictObject({
    title: z.string(),
    description: z.string(),
    quantity: QuantitySchema,
    unitPrice: z.int(),
  })
  .partial();

export const DocumentEditSchema = z.discriminatedUnion("op", [
  SetSchema,
  z.strictObject({
    op: z.literal("addLine"),
    /** The new line's id; absent: one is made. */
    id: IdSchema.optional(),
    /** Insert after this line; absent: at the end. */
    after: IdSchema.optional(),
    line: NewLineSchema.optional(),
  }),
  /**
   * Many cells of the items table at once — a paste, a fill down, a range
   * cleared — as one change and one undo step. New lines are added first
   * (in order, each after `after` or at the end), so cells may name them.
   * A cell's `path` is within its line (`["title"]`, `["tax", "rate"]`,
   * `["custom", <column id>]`); an absent `value` removes the key.
   */
  z.strictObject({
    op: z.literal("editLines"),
    add: z.array(z.strictObject({ id: IdSchema, after: IdSchema.optional() })).max(10_000).default([]),
    cells: z
      .array(z.strictObject({ lineId: IdSchema, path: z.array(PathStepSchema).min(1), value: z.json().optional() }))
      .max(100_000),
  }),
  z.strictObject({ op: z.literal("removeLine"), lineId: IdSchema }),
  z.strictObject({ op: z.literal("duplicateLine"), lineId: IdSchema, id: IdSchema.optional() }),
  z.strictObject({ op: z.literal("moveLine"), lineId: IdSchema, to: z.int().min(0) }),
  /** Copy a saved client's details in as the buyer (`null`: none, Unregistered). */
  z.strictObject({ op: z.literal("linkClient"), clientId: IdSchema.nullable() }),
  /** Set the terms; a Net-N preset also sets the due date from the issue date. */
  z.strictObject({ op: z.literal("setTerms"), terms: TermsSchema.nullable() }),
  /** Set the issue date; with Net-N terms the due date follows. */
  z.strictObject({ op: z.literal("setIssueDate"), date: IsoDateSchema }),
  /** Attach an annex whose asset is stored already (`putAsset`). */
  z.strictObject({ op: z.literal("attachAnnex"), annex: AnnexSchema }),
  /** Remove an annex and every citation of it. */
  z.strictObject({ op: z.literal("removeAnnex"), annexId: IdSchema }),
  z.strictObject({ op: z.literal("moveAnnex"), annexId: IdSchema, to: z.int().min(0) }),
  z.strictObject({ op: z.literal("toggleCitation"), lineId: IdSchema, annexId: IdSchema }),
  z.strictObject({ op: z.literal("addColumn"), column: ColumnDefinitionSchema }),
  /**
   * Change a custom column: its name, type, formula (`null` or blank: typed
   * cells again), the line field it drives (`null`: none) and whether it is
   * kept off the page. The lines' cells follow in the same change and undo
   * step — a column that becomes computed loses its typed cells, a new type
   * keeps each cell whose meaning survives (`convertCell`) — and the field
   * it now drives is taken from any other column driving it.
   */
  z.strictObject({
    op: z.literal("editColumn"),
    columnId: IdSchema,
    changes: z.strictObject({
      name: z.string().max(200).optional(),
      type: z.enum(COLUMN_TYPES).optional(),
      formula: z.string().max(MAX_FORMULA).nullable().optional(),
      drives: z.enum(["quantity", "unitPrice"]).nullable().optional(),
      hidden: z.boolean().optional(),
    }),
  }),
  /** Remove a custom column and every line's cell for it. */
  z.strictObject({ op: z.literal("removeColumn"), columnId: IdSchema }),
]);
export type DocumentEdit = z.infer<typeof DocumentEditSchema>;

/** The bytes of an asset to store, and what to call it. */
const AssetInputSchema = z.strictObject({
  mediaType: z.enum(MEDIA_TYPES),
  originalName: NonBlankSchema.optional(),
  bytes: z.instanceof(Uint8Array),
});

/**
 * A client to import (SV4): a saved client's own fields, its id made by the
 * caller; the engine stamps its creation. The record made is parsed by the
 * client schema too, like any other.
 */
const ClientInputSchema = z.strictObject({
  id: IdSchema,
  name: NonBlankSchema,
  addresses: z.array(z.strictObject({ id: IdSchema, label: NonBlankSchema.exactOptional(), address: AddressSchema })),
  contacts: z.array(reachable(z.strictObject({ id: IdSchema, ...contactShape }))),
  taxIds: TaxIdListSchema,
  website: NonBlankSchema.exactOptional(),
  defaultCurrency: CurrencyCodeSchema.exactOptional(),
  defaultLanguage: LanguageSchema.exactOptional(),
});
export type ClientInput = z.infer<typeof ClientInputSchema>;

export const CommandSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("createBusiness"),
    id: IdSchema.optional(),
    legalName: z.string().optional(),
  }),
  z.strictObject({ type: z.literal("editBusiness"), id: IdSchema, edit: SetSchema }),
  z.strictObject({ type: z.literal("createClient"), id: IdSchema.optional(), name: z.string().optional() }),
  z.strictObject({ type: z.literal("editClient"), id: IdSchema, edit: SetSchema }),
  z.strictObject({ type: z.literal("deleteClient"), id: IdSchema }),
  /**
   * Many clients at once, from a spreadsheet (SV4): all of them or none,
   * one change and one undo step. An id already in the library is refused.
   * Answers how many were added.
   */
  z.strictObject({ type: z.literal("importClients"), clients: z.array(ClientInputSchema).min(1).max(10_000) }),
  z.strictObject({
    type: z.literal("createDraft"),
    businessId: IdSchema,
    id: IdSchema.optional(),
    clientId: IdSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("editDocument"),
    id: IdSchema,
    edit: DocumentEditSchema,
    /**
     * Part of the same undo step as the previous edit of this field, however
     * long after it: the text an IME composition commits, seconds after the
     * composition cleared the selection. Ignored for any other field.
     */
    continues: z.literal(true).optional(),
  }),
  /**
   * Change the design a draft is shown in (DS1, PLAN decision 27): `path`
   * is within the design — its `name`, `theme`, `margins`, `pageFooter` or
   * `sections` (DS2's layout: a section by `{ id }`, or all of them at once
   * for a move). The design that results must parse: no section hides the
   * title, the number, a party, the lines or the totals. On a starter
   * design, the first change makes a copy, points the draft at it and
   * changes the copy, as one undo step; on a saved design, the change
   * restyles every draft that uses it. A number or a string set in quick
   * succession on one path (a slider dragged, a colour picked) joins one
   * undo step, as typing does; any other value is a step of its own.
   */
  z.strictObject({ type: z.literal("editDesign"), documentId: IdSchema, edit: SetSchema }),
  /**
   * A saved copy of a design — a starter or a saved one (DS4): "Bold
   * (copy)". With `documentId`, that draft is shown in the copy ("save as
   * my design"). One undo step. Answers the copy's id.
   */
  z.strictObject({ type: z.literal("duplicateDesign"), designId: IdSchema, documentId: IdSchema.optional() }),
  /**
   * Delete a saved design (tombstoned): it leaves the list; the drafts that
   * use it keep their look, and undo brings it back. A starter cannot be.
   */
  z.strictObject({ type: z.literal("deleteDesign"), designId: IdSchema }),
  /** Show every draft in one design — issued documents keep theirs — as one undo step. */
  z.strictObject({ type: z.literal("useDesignForDrafts"), designId: IdSchema }),
  z.strictObject({ type: z.literal("duplicateDocument"), id: IdSchema, newId: IdSchema.optional() }),
  z.strictObject({ type: z.literal("deleteDraft"), id: IdSchema }),
  /** Issue a draft. Its warnings must have been shown: `acceptWarnings` says they were. */
  z.strictObject({ type: z.literal("issue"), id: IdSchema, acceptWarnings: z.boolean() }),
  z.strictObject({
    type: z.literal("createCreditNote"),
    invoiceId: IdSchema,
    id: IdSchema.optional(),
    selection: z.array(z.strictObject({ lineId: IdSchema, quantity: QuantitySchema })).optional(),
  }),
  z.strictObject({
    type: z.literal("recordPayment"),
    documentId: IdSchema,
    id: IdSchema.optional(),
    amount: z.int(),
    date: IsoDateSchema,
  }),
  z.strictObject({ type: z.literal("deletePayment"), id: IdSchema }),
  z.strictObject({ type: z.literal("putAsset"), asset: AssetInputSchema }),
  /** The whole library as a backup file (task M5). Changes nothing. */
  z.strictObject({ type: z.literal("exportLibrary") }),
  /** One document as an `.invoice` package. Changes nothing. */
  z.strictObject({ type: z.literal("exportDocument"), id: IdSchema }),
  /**
   * A backup or package read back in. Each record goes in on its own (last
   * writer wins; issued documents never change); its answer reports what
   * came in, what was already here and what was left out, and why. Not
   * undoable: it is a merge of whole records, not an edit.
   */
  z.strictObject({ type: z.literal("importArchive"), file: z.instanceof(Blob) }),
  z.strictObject({ type: z.literal("undo") }),
  z.strictObject({ type: z.literal("redo") }),
]);
export type Command = z.infer<typeof CommandSchema>;
export type CommandType = Command["type"];

/** Why a command did nothing. Nothing of a failed command is written or shown. */
export interface CommandError {
  code:
    | "invalid" // the command is not one this engine knows
    | "notFound" // a record it names is not there
    | "refused" // the model refuses what it would make (a schema, an issued document)
    | "issueBlocked" // issuing found errors, or warnings not accepted
    | "storage" // storage refused or failed; the records were read back
    | "nothingToUndo";
  message: string;
  /** Each problem, where there are several (issue checks, schema issues). */
  problems?: Array<{ path: string; message: string }>;
}

export type CommandResult = { ok: true; value?: unknown } | { ok: false; error: CommandError };
