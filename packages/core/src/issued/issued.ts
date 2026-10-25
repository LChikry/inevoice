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
   * Frozen with the record, and checked at freeze time to equal
   * `computeTotals` of the frozen document, because the totals rules may
   * change later — EN 16931's per-category VAT rounding (BR-CO-17) is an open
   * question for C2 — and such a change must never move the amounts of an
   * issued invoice away from the PDF that was sent. Paid and balance cannot be
   * recomputed (the payments are records of their own, and more may follow);
   * the balance is checked against what was printed as paid.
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

    const expected = computeTotals(r.document, []);
    const differs = (path: Array<string | number>, frozen: unknown, computed: unknown) => {
      const message = `Frozen as ${String(frozen)}, but the document's is ${String(computed)}`;
      ctx.addIssue({ code: "custom", path: ["totals", ...path], message });
    };
    if (r.totals.lines.length !== expected.lines.length) {
      differs(["lines"], `${r.totals.lines.length} lines`, `${expected.lines.length} lines`);
    } else {
      expected.lines.forEach((line, i) => {
        for (const key of LINE_AMOUNTS) {
          const frozen = r.totals.lines[i]![key];
          if (frozen !== line[key]) differs(["lines", i, key], frozen, line[key]);
        }
      });
    }
    for (const key of DOCUMENT_AMOUNTS) {
      if (r.totals[key] !== expected[key]) differs([key], r.totals[key], expected[key]);
    }
    if (r.totals.balanceDue !== r.totals.total - r.totals.paid) {
      const message = "The balance due is not the total less what was printed as paid";
      ctx.addIssue({ code: "custom", path: ["totals", "balanceDue"], message });
    }
  });

export type IssuedRecordResult = { ok: true; record: IssuedRecord } | { ok: false; error: string };

/**
 * The issued record for `data`, or why there can be none. Validated with
 * `IssuedRecordSchema` first; the record is the parsed copy, deep-frozen, so
 * the caller's objects stay theirs and mutable — and an immer draft can be
 * passed directly, since nothing in the record refers to it.
 */
export function freezeIssuedRecord(data: IssuedRecordData): IssuedRecordResult {
  return parseIssuedRecord(data);
}

/**
 * The issued record in `raw` — from storage, an import, or `freezeIssuedRecord`
 * — validated and frozen, or what is wrong with it. Never throws.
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
  // and only here (and in `freezeIssuedRecord`, which comes here).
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
