import { z } from "zod";
import { AssetHashSchema, type AssetHash } from "../assets/asset";
import { DesignSnapshotSchema, type DesignSnapshot } from "../design/design";
import { IssuedDocumentSchema, type IssuedDocument } from "../record/document";
import { reportDuplicates } from "../record/refine";
import { IsoDateTimeSchema, type IsoDateTime } from "../record/scalars";

/**
 * The **issued record**: everything needed to show, forever, exactly the
 * document that was sent — the frozen document, the design as it was, the
 * fonts it was set in, the PDF itself, and which build of the app issued it.
 * Written once, when the document is issued; never changed and never deleted.
 *
 * Immutable twice over: `IssuedRecord` is deeply readonly, so code that writes
 * to one does not compile, and `freezeIssuedRecord` — the only way to make one
 * — deep-freezes a private copy, so code that writes through a cast throws.
 */

/** `T` with every property and array, at every depth, readonly. */
export type DeepReadonly<T> = T extends readonly (infer E)[]
  ? ReadonlyArray<DeepReadonly<E>>
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

/** The issued record's contents, before they are frozen. */
export interface IssuedRecordData {
  /**
   * The document as issued, payments printed on it included. A payment
   * received later cannot be added here: the record is what was sent. Where
   * later payments are kept is for issuing (task M2) to decide.
   */
  document: IssuedDocument;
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

export type IssuedRecord = DeepReadonly<IssuedRecordData>;

const SemverSchema = z
  .string()
  .regex(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/,
    { error: "App version must be semver, e.g. 1.2.3" },
  );

export const IssuedRecordSchema = z
  .strictObject({
    document: IssuedDocumentSchema,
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
  });

/**
 * The issued record for `data`: a deep copy, deeply frozen. The caller's
 * objects are left as they were — theirs, and mutable.
 */
export function freezeIssuedRecord(data: IssuedRecordData): IssuedRecord {
  return deepFreeze(structuredClone(data));
}

/**
 * Validate an issued record coming back from storage or an import, and freeze
 * it. Reports what is wrong instead of throwing.
 */
export function parseIssuedRecord(
  raw: unknown,
): { ok: true; record: IssuedRecord } | { ok: false; error: string } {
  const result = IssuedRecordSchema.safeParse(raw);
  if (!result.success) {
    const error = result.error.issues
      .map((i) => (i.path.length > 0 ? `${i.path.join(".")}: ${i.message}` : i.message))
      .join("; ");
    return { ok: false, error };
  }
  return { ok: true, record: freezeIssuedRecord(result.data) };
}

function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}
