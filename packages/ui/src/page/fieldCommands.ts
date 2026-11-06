import type { Address, Terms } from "@inevoice/core/v3";
import type { FieldTarget } from "@inevoice/document";
import type { Command } from "@inevoice/engine";

/**
 * What an edit on the page sends: the command that sets a field to a value
 * the editor has parsed. One place decides it, so every field type edits the
 * document the same way from the page as from anywhere else.
 */
export function fieldCommand(documentId: string, target: FieldTarget, value: unknown): Command {
  const path = target.path;
  const head = path[0];
  // Dates and terms move the due date with them: their own commands.
  if (path.length === 1 && head === "issueDate" && typeof value === "string") {
    return { type: "editDocument", id: documentId, edit: { op: "setIssueDate", date: value } };
  }
  if (target.type === "terms") {
    return { type: "editDocument", id: documentId, edit: { op: "setTerms", terms: (value as Terms | null) ?? null } };
  }
  // No buyer yet: typing its name makes one.
  if (path.length === 1 && head === "buyer") {
    const name = typeof value === "string" ? value : "";
    return {
      type: "editDocument",
      id: documentId,
      edit: { op: "set", path: ["buyer"], value: { name, address: { lines: [] }, taxIds: [] } },
    };
  }
  // A cleared optional field is removed, not set to "" (the thank-you line
  // is the exception: "" is its "removed" state, and it is not optional).
  const cleared = value === "" || value === null || value === undefined;
  if (cleared && target.optional) {
    return { type: "editDocument", id: documentId, edit: { op: "set", path, value: undefined } };
  }
  // An address line cleared is taken out of the list.
  if (cleared && path.length === 4 && path[1] === "address" && path[2] === "lines") {
    return { type: "editDocument", id: documentId, edit: { op: "set", path, value: undefined } };
  }
  return { type: "editDocument", id: documentId, edit: { op: "set", path, value: value as never } };
}

/** The address with a new postal code and city, each removed when blank. */
export function withCityLine(address: Address, postalCode: string, city: string): Address {
  const { postalCode: _p, city: _c, ...rest } = address;
  return {
    ...rest,
    ...(postalCode.trim() ? { postalCode: postalCode.trim() } : {}),
    ...(city.trim() ? { city } : {}),
  };
}
