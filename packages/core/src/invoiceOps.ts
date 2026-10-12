import { todayISO } from "./dates";
import { deriveAcronym, suggestNumber } from "./numbering";
import { dueDateFromTerms } from "./terms";
import type { Annex, Client, Invoice, Party, TermsChoice } from "./types";

/**
 * Invoice mutation policy — the rules that keep an invoice internally
 * consistent, independent of React, immer and storage.
 *
 * Every operation takes the invoice as a mutable draft and returns nothing, so
 * core needs no immer dependency while the editor keeps calling them inside
 * `produce`. Each one preserves an invariant that the caller would otherwise
 * have to remember (citations never dangle; a terms preset implies a due date;
 * a client link and its prefilled BILL TO move together).
 */

/** The invoice-facing view of a client: contact fields, unset keys omitted. */
export function partyFromClient(c: Client): Party {
  return {
    name: c.name,
    ...(c.email !== undefined ? { email: c.email } : {}),
    ...(c.phone !== undefined ? { phone: c.phone } : {}),
    ...(c.address !== undefined ? { address: c.address } : {}),
    ...(c.website !== undefined ? { website: c.website } : {}),
  };
}

/** Attach to a client: id and prefilled BILL TO always move together. */
export function linkClient(draft: Invoice, client: Client): void {
  draft.clientId = client.id;
  draft.billTo = partyFromClient(client);
}

/** Detach from a client, keeping whatever BILL TO the user has typed. */
export function unlinkClient(draft: Invoice): void {
  delete draft.clientId;
}

/** Append an annex. It takes the next letter simply by being last. */
export function addAnnex(draft: Invoice, annex: Annex): void {
  draft.annexes.push(annex);
}

/** Rename an annex. Unknown id: no-op. */
export function retitleAnnex(draft: Invoice, id: string, title: string): void {
  const annex = draft.annexes.find((a) => a.id === id);
  if (annex) annex.title = title;
}

/** Remove an annex and drop every citation pointing at it. */
export function removeAnnex(draft: Invoice, id: string): void {
  draft.annexes = draft.annexes.filter((a) => a.id !== id);
  for (const item of draft.items) {
    item.annexRefs = item.annexRefs.filter((ref) => ref !== id);
  }
}

/** Move an annex one slot up (-1) or down (+1). No-op at the ends. */
export function moveAnnex(draft: Invoice, id: string, dir: -1 | 1): void {
  const i = draft.annexes.findIndex((a) => a.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= draft.annexes.length) return;
  const [moved] = draft.annexes.splice(i, 1);
  draft.annexes.splice(j, 0, moved!);
}

/** Toggle whether an item cites an annex (many-to-many). Unknown item: no-op. */
export function toggleCitation(draft: Invoice, itemId: string, annexId: string): void {
  const item = draft.items.find((x) => x.id === itemId);
  if (!item) return;
  item.annexRefs = item.annexRefs.includes(annexId)
    ? item.annexRefs.filter((ref) => ref !== annexId)
    : [...item.annexRefs, annexId];
}

/**
 * Set (or clear) the payment terms. A preset recomputes the due date from the
 * issue date; free text leaves the due date under the user's control.
 */
export function applyTerms(draft: Invoice, terms: TermsChoice | undefined): void {
  if (terms === undefined) {
    delete draft.terms;
    return;
  }
  draft.terms = terms;
  if (terms.preset) {
    draft.dueDate = dueDateFromTerms(terms.preset, draft.issueDate ?? todayISO());
  }
}

/** Next free number in an acronym's sequence, read off the stored invoices. */
export function nextNumberFor(
  acronym: string,
  invoices: ReadonlyArray<Pick<Invoice, "number">>,
): string {
  return suggestNumber(
    acronym,
    invoices.map((i) => i.number),
  );
}

/** Same, for an ad-hoc BILL TO name with no client record behind it. */
export function nextNumberForName(
  name: string,
  invoices: ReadonlyArray<Pick<Invoice, "number">>,
): string {
  return nextNumberFor(deriveAcronym(name), invoices);
}
