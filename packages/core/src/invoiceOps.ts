import { relabelAttachments } from "./annex";
import { todayISO } from "./dates";
import { newId } from "./id";
import { deriveAcronym, suggestNumber } from "./numbering";
import { dueDateFromTerms } from "./terms";
import type { Client, Invoice, Party, TermsChoice } from "./types";

/**
 * Invoice mutation policy — the rules that keep an invoice internally
 * consistent, independent of React, immer and storage.
 *
 * Every operation takes the invoice as a mutable draft and returns nothing, so
 * core needs no immer dependency while the editor keeps calling them inside
 * `produce`. Each one preserves an invariant that the caller would otherwise
 * have to remember (letters track array order; citations never dangle; a terms
 * preset implies a due date).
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

/** Append a PDF; its letter follows from its position. */
export function addAttachment(
  draft: Invoice,
  a: { title: string; fileName: string; data: Blob },
): void {
  draft.attachments.push({
    id: newId(),
    letter: "",
    title: a.title,
    fileName: a.fileName,
    data: a.data,
  });
  draft.attachments = relabelAttachments(draft.attachments);
}

/** Remove an annex, relabel the rest, and drop every citation pointing at it. */
export function removeAttachment(draft: Invoice, id: string): void {
  draft.attachments = relabelAttachments(draft.attachments.filter((a) => a.id !== id));
  for (const item of draft.items) {
    item.annexRefs = item.annexRefs.filter((ref) => ref !== id);
  }
}

/** Move an annex one slot up (-1) or down (+1); letters reassigned. No-op at the ends. */
export function moveAttachment(draft: Invoice, id: string, dir: -1 | 1): void {
  const i = draft.attachments.findIndex((a) => a.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= draft.attachments.length) return;
  const [moved] = draft.attachments.splice(i, 1);
  draft.attachments.splice(j, 0, moved!);
  draft.attachments = relabelAttachments(draft.attachments);
}

/** Toggle whether an item cites an annex (many-to-many). Unknown item: no-op. */
export function toggleCitation(draft: Invoice, itemId: string, attachmentId: string): void {
  const item = draft.items.find((x) => x.id === itemId);
  if (!item) return;
  item.annexRefs = item.annexRefs.includes(attachmentId)
    ? item.annexRefs.filter((ref) => ref !== attachmentId)
    : [...item.annexRefs, attachmentId];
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
