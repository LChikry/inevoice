import { z } from "zod";
import { AssetHashSchema, type AssetHash } from "../assets/asset";
import { DesignSnapshotSchema, type DesignSnapshot } from "../design/design";
import { IssuedDocumentSchema, type IssuedDocument } from "../record/document";
import { reportDuplicates } from "../record/refine";
import { IsoDateTimeSchema, type IsoDateTime } from "../record/scalars";
import { computeTotals, DocumentTotalsSchema, type DocumentTotals } from "../record/totals";

/**
 * The **issued record**: everything needed to show, forever, exactly the
 * document that was sent — the frozen document and its totals, the design as
 * it was, the fonts it was set in, the PDF itself, and which build of the app
 * issued it. Written once, when the document is issued; never changed and
 * never deleted.
 *
 * Immutable three times over. `IssuedRecord` is deeply readonly, so code that
 * writes to one does not compile; it is branded, so an object literal cannot
 * pass for one; and the only two functions that make one —
 * `freezeIssuedRecord` and `parseIssuedRecord` — validate it with
 * `IssuedRecordSchema` and deep-freeze the parsed copy, so code that writes
 * through a cast throws. An issued record the schema would refuse cannot be
 * constructed.
 */

/** `T` with every property and array, at every depth, readonly. */
export type DeepReadonly<T> = T extends readonly (infer E)[]
  ? ReadonlyArray<DeepReadonly<E>>
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

/** The issued record's contents, before they are frozen. */
export interface IssuedRecordData {
  /** The document as issued. */
  document: IssuedDocument;
  /**
   * Its totals, as printed on the PDF — paid and balance due included (BT-113,
   * BT-115), as they stood at issue.
   *
   * Frozen with the record because the totals rules may change later —
   * EN 16931's per-category VAT rounding (BR-CO-17) and the rounding of a
   * negative half are both open — and such a change must never move the
   * amounts of an issued invoice away from the PDF that was sent.
   *
   * So they are compared with `computeTotals` of the document **once**, when
   * the record is made (`freezeIssuedRecord`), and never again: on load
   * (`parseIssuedRecord`, the schema) they are only checked against
   * themselves — one per line, each base the amount less its share, the sums,
   * the total, and the balance against what was printed as paid. A record
   * issued under older rules keeps loading, with the amounts it printed. Paid
   * cannot be recomputed at all: payments are records of their own, and more
   * may follow.
   */
  totals: DocumentTotals;
  /** The design it was rendered with, frozen at issue. */
  design: DesignSnapshot;
  /** The font files it was set in, by asset hash. */
  fonts: AssetHash[];
  /** The rendered PDF that was sent, by asset hash. */
  pdf: AssetHash;
  /** The build of the app that issued it (semver). */
  appVersion: string;
  issuedAt: IsoDateTime;
}

/** Type-only: no value has this key, so nothing but a cast can add it. */
declare const issuedRecordBrand: unique symbol;

export type IssuedRecord = DeepReadonly<IssuedRecordData> & {
  readonly [issuedRecordBrand]: true;
};

const SemverSchema = z
  .string()
  .regex(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/,
    { error: "App version must be semver, e.g. 1.2.3" },
  );

const LINE_AMOUNTS = ["amount", "discountShare", "taxBase", "tax"] as const;
const DOCUMENT_AMOUNTS = ["subtotal", "discountAmount", "taxAmount", "hasTax", "total"] as const;

export const IssuedRecordSchema = z
  .strictObject({
    document: IssuedDocumentSchema,
    totals: DocumentTotalsSchema,
    design: DesignSnapshotSchema,
    fonts: z.array(AssetHashSchema),
    pdf: AssetHashSchema,
    appVersion: SemverSchema,
    issuedAt: IsoDateTimeSchema,
  })
  .superRefine((r, ctx) => {
    reportDuplicates(ctx, ["fonts"], r.fonts, (h) => h, (h) => `Font listed twice: ${h}`);
    // The snapshot is of the design the document names, frozen; any other
    // design would render a document that was never sent.
    if (r.design.designId !== r.document.designId) {
      const message =
        `The design snapshot is of ${r.design.designId}; ` +
        `the document's design is ${r.document.designId}`;
      ctx.addIssue({ code: "custom", path: ["design", "designId"], message });
    }

    for (const problem of inconsistentTotals(r.document, r.totals)) {
      ctx.addIssue({ code: "custom", path: ["totals", ...problem.path], message: problem.message });
    }
  });

/**
 * Where the frozen totals disagree with themselves — the arithmetic every
 * version of the totals rules shares, whatever its rounding. Computed in
 * bigint: each amount is within ±10^15, but a sum of many need not be.
 */
function inconsistentTotals(
  document: IssuedDocument,
  t: DocumentTotals,
): Array<{ path: Array<string | number>; message: string }> {
  if (t.lines.length !== document.lines.length) {
    const message = `${t.lines.length} line totals for ${document.lines.length} lines`;
    return [{ path: ["lines"], message }];
  }
  const problems: Array<{ path: Array<string | number>; message: string }> = [];
  const b = BigInt;
  t.lines.forEach((l, i) => {
    if (b(l.taxBase) !== b(l.amount) - b(l.discountShare)) {
      const message = "Not the amount less its discount share";
      problems.push({ path: ["lines", i, "taxBase"], message });
    }
  });
  const sum = (values: number[]) => values.reduce((s, v) => s + b(v), 0n);
  if (b(t.subtotal) !== sum(t.lines.map((l) => l.amount))) {
    problems.push({ path: ["subtotal"], message: "Not the sum of the line amounts" });
  }
  if (b(t.taxAmount) !== sum(t.lines.map((l) => l.tax))) {
    problems.push({ path: ["taxAmount"], message: "Not the sum of the line taxes" });
  }
  if (b(t.total) !== b(t.subtotal) - b(t.discountAmount) + b(t.taxAmount)) {
    problems.push({ path: ["total"], message: "Not the subtotal less the discount plus the tax" });
  }
  if (b(t.balanceDue) !== b(t.total) - b(t.paid)) {
    const message = "The balance due is not the total less what was printed as paid";
    problems.push({ path: ["balanceDue"], message });
  }
  return problems;
}

/** Where `frozen` differs from today's `computeTotals` of `document` (paid aside). */
function differsFromToday(document: IssuedDocument, frozen: DocumentTotals): string[] {
  const today = computeTotals(document, []);
  const problems: string[] = [];
  const differs = (path: string, was: unknown, is: unknown) =>
    problems.push(`totals.${path}: Frozen as ${String(was)}, but the document's is ${String(is)}`);
  today.lines.forEach((line, i) => {
    for (const key of LINE_AMOUNTS) {
      const was = frozen.lines[i]![key];
      if (was !== line[key]) differs(`lines.${i}.${key}`, was, line[key]);
    }
  });
  for (const key of DOCUMENT_AMOUNTS) {
    if (frozen[key] !== today[key]) differs(key, frozen[key], today[key]);
  }
  return problems;
}

export type IssuedRecordResult = { ok: true; record: IssuedRecord } | { ok: false; error: string };

/**
 * The issued record for `data`, made at issue, or why there can be none.
 * Validated with `IssuedRecordSchema`, and its totals must be today's
 * `computeTotals` of the document (paid as printed) — the one time they are
 * compared with the rules. The record is the parsed copy, deep-frozen, so the
 * caller's objects stay theirs and mutable, and an immer draft can be passed
 * directly, since nothing in the record refers to it.
 */
export function freezeIssuedRecord(data: IssuedRecordData): IssuedRecordResult {
  const parsed = parseIssuedRecord(data);
  if (!parsed.ok) return parsed;
  const record = parsed.record;
  const problems = differsFromToday(
    record.document as IssuedDocument,
    record.totals as DocumentTotals,
  );
  return problems.length === 0 ? parsed : { ok: false, error: problems.join("; ") };
}

/**
 * The issued record in `raw` — from storage or an import — validated and
 * frozen, or what is wrong with it. Its totals are checked against themselves
 * only, never recomputed: a record issued under older totals rules loads with
 * the amounts it printed. Never throws on plain data.
 */
export function parseIssuedRecord(raw: unknown): IssuedRecordResult {
  const result = IssuedRecordSchema.safeParse(raw);
  if (!result.success) {
    const error = result.error.issues
      .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    return { ok: false, error };
  }
  // zod builds its output afresh — new objects and arrays all the way down —
  // so freezing it freezes nothing the caller holds. The brand is added here,
  // and only here (`freezeIssuedRecord` comes here first).
  const data: IssuedRecordData = result.data;
  return { ok: true, record: deepFreeze(data) as DeepReadonly<IssuedRecordData> as IssuedRecord };
}

function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}
