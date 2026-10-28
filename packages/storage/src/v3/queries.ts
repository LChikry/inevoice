import type { Document, Hlc } from "@inevoice/core/v3";
import type { DocumentQuery, OperationRange } from "./port";

/**
 * What a list query means, once, for every adapter. An adapter may narrow
 * the candidates with an index first, but whatever it returns must pass
 * these, in this order — so a backend's index cannot change an answer.
 */

/** By UTF-16 code unit: the order IndexedDB and SQLite's BINARY collation keep keys in. */
export function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whether `doc` is one `query` asks for. Tombstoned drafts only when asked. */
export function documentMatches(doc: Document, query: DocumentQuery): boolean {
  if (!query.includeDeleted && doc.status === "draft" && doc.deletedAt !== undefined) return false;
  if (query.status !== undefined && doc.status !== query.status) return false;
  if (query.clientId !== undefined) {
    const clientId = doc.buyer?.clientId;
    if (query.clientId === null ? clientId !== undefined : clientId !== query.clientId)
      return false;
  }
  const { from, to } = query.issueDate ?? {};
  if (from !== undefined && doc.issueDate < from) return false;
  if (to !== undefined && doc.issueDate > to) return false;
  return true;
}

/** Whether a clock falls in `[from, to)`. */
export function inRange(
  hlc: Hlc,
  range: OperationRange,
  compare: (a: Hlc, b: Hlc) => number,
): boolean {
  if (range.from !== undefined && compare(hlc, range.from) < 0) return false;
  if (range.to !== undefined && compare(hlc, range.to) >= 0) return false;
  return true;
}
