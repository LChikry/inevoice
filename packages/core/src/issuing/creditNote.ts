import { toScaled, type Decimal } from "../record/decimal";
import { IssuedDocumentSchema, type DraftDocument, type IssuedDocument } from "../record/document";
import { describeIssues } from "../record/refine";
import { IdSchema, IsoDateSchema, IsoDateTimeSchema } from "../record/scalars";
import { QuantitySchema } from "../record/decimal";
import { ClockStampSchema } from "../operations/hlc";
import { z } from "zod";
import type { Line } from "../record/line";
import type { Id, IsoDate, IsoDateTime } from "../record/scalars";
import { computeTotals } from "../record/totals";
import type { ClockStamp } from "../operations/hlc";

/**
 * **Credit notes** — how an issued invoice is corrected (it is never edited
 * or deleted).
 *
 * **Sign rule** (PLAN decision 21): a credit note's lines carry the amounts
 * credited as *positive* values, and `kind: "creditNote"` says they are
 * credited — EN 16931's convention (type code 381, BT-3), which every
 * e-invoice export needs anyway. So a credit note totals like an invoice, its
 * PDF reads naturally ("Total credited 120.00"), and the totals' rounding of a
 * negative half (toward +∞, which would credit −2 for −2.5 but charge +3 for
 * 2.5) never applies to a credited amount. A credit *line* of the invoice (a
 * negative unit price) stays negative in the note: it reverses a credit.
 * The register shows a credit note's total as money going back.
 */

/** Which lines, and how much of each, a partial credit reverses. */
export type CreditSelection = ReadonlyArray<{ lineId: Id; quantity: Decimal }>;

export interface CreditNoteOptions {
  id: Id;
  issueDate: IsoDate;
  createdAt: IsoDateTime;
  lastChange: ClockStamp;
  /** Absent: reverse the whole invoice. */
  selection?: CreditSelection;
}

const OptionsSchema = z.strictObject({
  id: IdSchema,
  issueDate: IsoDateSchema,
  createdAt: IsoDateTimeSchema,
  lastChange: ClockStampSchema,
  selection: z.array(z.strictObject({ lineId: IdSchema, quantity: QuantitySchema })).exactOptional(),
});

/**
 * A draft credit note reversing `invoice` — wholly, or the lines and
 * quantities in `selection` — or why there can be none. The draft is the
 * invoice's record (parties, currency, language, design, account) with its
 * own id, dates and lines; it holds no annexes or citations (the PDF it
 * corrects is the reference), no terms and no due date (nothing is due).
 *
 * A percentage discount is copied as it is. A fixed one is credited in
 * proportion: whole when the whole invoice is, else the discount shares of
 * the credited quantities, rounded half-up — so a partial credit never
 * gives back discount the client was not given on those lines.
 */
export function creditNoteDraft(
  issued: IssuedDocument,
  creditOptions: CreditNoteOptions,
): { ok: true; draft: DraftDocument } | { ok: false; error: string } {
  const parsedInvoice = IssuedDocumentSchema.safeParse(issued);
  if (!parsedInvoice.success) return { ok: false, error: describeIssues(parsedInvoice.error) };
  const parsedOptions = OptionsSchema.safeParse(creditOptions);
  if (!parsedOptions.success) return { ok: false, error: describeIssues(parsedOptions.error) };
  const invoice = parsedInvoice.data;
  const options = parsedOptions.data;
  if (invoice.kind !== "invoice") return { ok: false, error: "Only an invoice can be credited" };
  const byId = new Map(invoice.lines.map((l, i) => [l.id, { line: l, index: i }]));
  const selection: CreditSelection =
    options.selection ?? invoice.lines.map((l) => ({ lineId: l.id, quantity: l.quantity }));
  if (options.id === invoice.id) return { ok: false, error: "A credit note needs an id of its own" };
  if (selection.length === 0) return { ok: false, error: "Choose at least one line to credit" };

  const seen = new Set<Id>();
  const lines: Line[] = [];
  const fractions: Array<{ index: number; num: bigint; den: bigint }> = [];
  for (const { lineId, quantity } of selection) {
    const found = byId.get(lineId);
    if (!found) return { ok: false, error: `The invoice has no line ${lineId}` };
    if (seen.has(lineId)) return { ok: false, error: `Line ${lineId} is chosen twice` };
    seen.add(lineId);
    const q = toScaled(quantity);
    const max = toScaled(found.line.quantity);
    if (q.units <= 0n) return { ok: false, error: `Line ${found.index + 1}: credit a quantity above 0` };
    // Compare q / 10^qs with max / 10^ms without division.
    const qx = q.units * 10n ** BigInt(max.scale);
    const mx = max.units * 10n ** BigInt(q.scale);
    if (qx > mx) {
      return { ok: false, error: `Line ${found.index + 1}: at most ${found.line.quantity} can be credited` };
    }
    lines.push({ ...found.line, quantity, citations: [] });
    fractions.push({ index: found.index, num: qx, den: mx });
  }

  const whole =
    selection.length === invoice.lines.length &&
    fractions.every((f) => f.num === f.den);
  let discount = invoice.discount;
  if (discount?.kind === "fixed" && !whole) {
    const shares = computeTotals(invoice, []).lines;
    let credited = 0n;
    for (const f of fractions) {
      const share = BigInt(shares[f.index]!.discountShare);
      // share × num / den, half-up (shares are never negative).
      credited += f.den === 0n ? 0n : (2n * share * f.num + f.den) / (2n * f.den);
    }
    discount = credited === 0n ? undefined : { kind: "fixed", amount: Number(credited) };
  }

  const {
    id: _id,
    status: _status,
    number,
    series: _series,
    fiscalYear: _fy,
    sequence: _seq,
    kind: _kind,
    dueDate: _due,
    terms: _terms,
    discount: _discount,
    annexes: _annexes,
    lines: _lines,
    ...record
  } = invoice;
  const draft: DraftDocument = {
    ...record,
    id: options.id,
    kind: "creditNote",
    status: "draft",
    creditFor: { documentId: invoice.id, number, issueDate: invoice.issueDate },
    issueDate: options.issueDate,
    lines,
    annexes: [],
    ...(discount !== undefined ? { discount } : {}),
    createdAt: options.createdAt,
    lastChange: options.lastChange,
  };
  return { ok: true, draft };
}
