import { IssuedDocumentSchema, type IssuedDocument } from "../record/document";
import type { Id } from "../record/scalars";
import { compareText } from "../operations/hlc";

/**
 * The **gap report**: per business, series and fiscal year, what was issued,
 * and anything a tax inspector would ask about — a missing sequence (there
 * should be none: drafts have no number, so nothing can leave a hole) or a
 * document dated before the one numbered ahead of it.
 */
export interface SeriesReport {
  businessId: Id;
  series: Id;
  fiscalYear: number;
  count: number;
  first: string;
  last: string;
  /** Sequences between 1 and the highest issued that no document has. */
  gaps: number[];
  /** Documents whose issue date is earlier than the previous sequence's. */
  outOfOrder: Array<{ number: string; issueDate: string; previous: { number: string; issueDate: string } }>;
}

export function seriesReport(issued: readonly IssuedDocument[]): SeriesReport[] {
  const groups = new Map<string, IssuedDocument[]>();
  // Read as data: what the schema refuses is not an issued document, and is left out.
  const valid = (Array.isArray(issued) ? (issued as unknown[]) : []).flatMap((raw) => {
    const r = IssuedDocumentSchema.safeParse(raw);
    return r.success ? [r.data] : [];
  });
  for (const d of valid) {
    const key = JSON.stringify([d.businessId, d.series, d.fiscalYear]);
    const group = groups.get(key);
    if (group) group.push(d);
    else groups.set(key, [d]);
  }
  const reports: SeriesReport[] = [];
  for (const docs of groups.values()) {
    docs.sort((a, b) => a.sequence - b.sequence);
    const present = new Set(docs.map((d) => d.sequence));
    const highest = docs[docs.length - 1]!.sequence;
    const gaps: number[] = [];
    for (let s = 1; s <= highest; s++) if (!present.has(s)) gaps.push(s);
    const outOfOrder: SeriesReport["outOfOrder"] = [];
    docs.forEach((d, i) => {
      const prev = docs[i - 1];
      if (prev && d.issueDate < prev.issueDate) {
        outOfOrder.push({
          number: d.number,
          issueDate: d.issueDate,
          previous: { number: prev.number, issueDate: prev.issueDate },
        });
      }
    });
    const first = docs[0]!;
    reports.push({
      businessId: first.businessId,
      series: first.series,
      fiscalYear: first.fiscalYear,
      count: docs.length,
      first: first.number,
      last: docs[docs.length - 1]!.number,
      gaps,
      outOfOrder,
    });
  }
  return reports.sort(
    (a, b) =>
      compareText(a.businessId, b.businessId) ||
      compareText(a.series, b.series) ||
      a.fiscalYear - b.fiscalYear,
  );
}
