import {
  buyerSnapshot,
  convertCell,
  type ColumnDefinition,
  type CurrencyCode,
  type Business,
  type Client,
  type DraftDocument,
  type IsoDate,
  type Line,
  type LineTax,
  type Terms,
} from "@inevoice/core";
import type { Draft } from "immer";
import type { DocumentEdit, PathStep } from "./commands";

/**
 * Applying an edit to a record, inside an immer recipe — so the patches that
 * make it and undo it come out of immer, and the result is parsed by its
 * schema before the engine keeps it. Each function throws `EditError` for an
 * edit that names something the record does not have; the engine turns that
 * into a command error, and nothing is changed.
 */
export class EditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditError";
  }
}

/** The plain path `steps` names in `record`: each `{ id }` becomes its item's index. */
export function resolvePath(record: unknown, steps: readonly PathStep[]): Array<string | number> {
  const path: Array<string | number> = [];
  let at: unknown = record;
  for (const step of steps) {
    if (typeof step === "object") {
      if (!Array.isArray(at)) throw new EditError(`No list at ${path.join(".") || "the root"}`);
      const index = at.findIndex((item: unknown) => (item as { id?: unknown })?.id === step.id);
      if (index < 0) throw new EditError(`No item ${step.id} at ${path.join(".") || "the root"}`);
      path.push(index);
      at = at[index];
    } else {
      path.push(step);
      at = typeof at === "object" && at !== null ? (at as Record<string | number, unknown>)[step] : undefined;
    }
  }
  return path;
}

/**
 * Sets (or, with `value` undefined, removes) the value at `path` of the
 * draft, creating no intermediate object: the parent must exist. The
 * result's schema is the judge of whether the value belongs there.
 */
export function setAt(target: object, path: readonly (string | number)[], value: unknown): void {
  let parent: unknown = target;
  for (const step of path.slice(0, -1)) {
    parent = (parent as Record<string | number, unknown>)[step];
    if (typeof parent !== "object" || parent === null) {
      throw new EditError(`Nothing to set at ${path.join(".")}`);
    }
  }
  const key = path[path.length - 1]!;
  const obj = parent as Record<string | number, unknown>;
  if (value === undefined) {
    if (Array.isArray(obj)) {
      if (typeof key !== "number" || key >= obj.length) throw new EditError(`No item at ${path.join(".")}`);
      obj.splice(key, 1);
    } else delete obj[key];
  } else if (Array.isArray(obj) && typeof key === "number" && key > obj.length) {
    throw new EditError(`No item at ${path.join(".")}`);
  } else {
    obj[key] = value;
  }
}

/** Fields of a document no edit may set: identity, issuing, history. */
const LOCKED_FIELDS = new Set([
  "id",
  "kind",
  "status",
  "number",
  "series",
  "fiscalYear",
  "sequence",
  "creditFor",
  "businessId",
  "createdAt",
  "lastChange",
  "deletedAt",
]);
const LOCKED_RECORD_FIELDS = new Set(["id", "createdAt", "lastChange", "deletedAt"]);

export function checkSettable(path: readonly (string | number)[], record: "document" | "other"): void {
  const head = path[0];
  const locked = record === "document" ? LOCKED_FIELDS : LOCKED_RECORD_FIELDS;
  if (typeof head === "string" && locked.has(head)) {
    throw new EditError(`${head} is not edited directly`);
  }
}

/** The due date Net-N terms give for `issueDate`, or `undefined` for other terms. */
export function dueDateFor(terms: Terms | undefined, issueDate: IsoDate): IsoDate | undefined {
  if (terms?.kind !== "preset") return undefined;
  const days = { receipt: 0, net15: 15, net30: 30, net45: 45 }[terms.preset];
  const d = new Date(`${issueDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface EditContext {
  newId: () => string;
  clients: ReadonlyMap<string, Client>;
  business: Business | undefined;
}

const DEFAULT_TAX: LineTax = { category: "S", rate: "0" };

export function blankLine(id: string, tax: LineTax): Line {
  return {
    id,
    title: "",
    quantity: "1",
    unit: "C62",
    unitPrice: 0,
    tax: { ...tax },
    citations: [],
    custom: {},
  };
}

function lineIndex(doc: Draft<DraftDocument>, lineId: string): number {
  const i = doc.lines.findIndex((l) => l.id === lineId);
  if (i < 0) throw new EditError(`No line ${lineId}`);
  return i;
}

function annexIndex(doc: Draft<DraftDocument>, annexId: string): number {
  const i = doc.annexes.findIndex((a) => a.id === annexId);
  if (i < 0) throw new EditError(`No annex ${annexId}`);
  return i;
}

function move<T>(list: T[], from: number, to: number): void {
  const [item] = list.splice(from, 1);
  list.splice(Math.min(to, list.length), 0, item!);
}

/** Applies `edit` to a draft document, in an immer recipe. */
export function applyDocumentEdit(doc: Draft<DraftDocument>, edit: DocumentEdit, ctx: EditContext): void {
  switch (edit.op) {
    case "set": {
      const path = resolvePath(doc, edit.path);
      checkSettable(path, "document");
      setAt(doc, path, edit.value);
      return;
    }
    case "addLine": {
      const at = edit.after === undefined ? doc.lines.length : lineIndex(doc, edit.after) + 1;
      const neighbour = doc.lines[at - 1] ?? doc.lines[at];
      const tax = neighbour?.tax ?? ctx.business?.defaults.lineTax ?? DEFAULT_TAX;
      const line = blankLine(edit.id ?? ctx.newId(), tax);
      if (neighbour) line.unit = neighbour.unit;
      Object.assign(line, edit.line ?? {});
      doc.lines.splice(at, 0, line);
      return;
    }
    case "editLines": {
      for (const added of edit.add) {
        applyDocumentEdit(doc, { op: "addLine", id: added.id, ...(added.after ? { after: added.after } : {}) }, ctx);
      }
      for (const cell of edit.cells) {
        lineIndex(doc, cell.lineId); // a line that is not there is refused by name
        const path = resolvePath(doc, ["lines", { id: cell.lineId }, ...cell.path]);
        checkSettable(path, "document");
        setAt(doc, path, cell.value);
      }
      return;
    }
    case "removeLine":
      doc.lines.splice(lineIndex(doc, edit.lineId), 1);
      return;
    case "duplicateLine": {
      const i = lineIndex(doc, edit.lineId);
      const copy = JSON.parse(JSON.stringify(doc.lines[i])) as Line;
      copy.id = edit.id ?? ctx.newId();
      doc.lines.splice(i + 1, 0, copy);
      return;
    }
    case "moveLine":
      move(doc.lines, lineIndex(doc, edit.lineId), edit.to);
      return;
    case "linkClient": {
      if (edit.clientId === null) {
        if (doc.buyer) delete doc.buyer.clientId;
        return;
      }
      const client = ctx.clients.get(edit.clientId);
      if (!client || client.deletedAt !== undefined) throw new EditError(`No client ${edit.clientId}`);
      const snap = buyerSnapshot(client);
      if (!snap.ok) throw new EditError(snap.error);
      doc.buyer = snap.snapshot;
      if (client.defaultCurrency && doc.lines.every((l) => l.unitPrice === 0)) {
        doc.currency = client.defaultCurrency;
      }
      if (client.defaultLanguage) doc.language = client.defaultLanguage;
      return;
    }
    case "setTerms": {
      if (edit.terms === null) delete doc.terms;
      else doc.terms = edit.terms;
      const due = dueDateFor(edit.terms ?? undefined, doc.issueDate);
      if (due !== undefined) doc.dueDate = due;
      return;
    }
    case "setIssueDate": {
      doc.issueDate = edit.date;
      const due = dueDateFor(doc.terms, edit.date);
      if (due !== undefined) doc.dueDate = due;
      return;
    }
    case "attachAnnex":
      if (doc.annexes.some((a) => a.id === edit.annex.id)) throw new EditError("That annex is attached already");
      doc.annexes.push(edit.annex);
      return;
    case "removeAnnex": {
      doc.annexes.splice(annexIndex(doc, edit.annexId), 1);
      for (const line of doc.lines) {
        const c = line.citations.indexOf(edit.annexId);
        if (c >= 0) line.citations.splice(c, 1);
      }
      return;
    }
    case "moveAnnex":
      move(doc.annexes, annexIndex(doc, edit.annexId), edit.to);
      return;
    case "toggleCitation": {
      annexIndex(doc, edit.annexId);
      const line = doc.lines[lineIndex(doc, edit.lineId)]!;
      const c = line.citations.indexOf(edit.annexId);
      if (c >= 0) line.citations.splice(c, 1);
      else {
        // Citations print in annex order, whatever order they were added in.
        line.citations.push(edit.annexId);
        const order = new Map(doc.annexes.map((a, i) => [a.id, i]));
        line.citations.sort((a, b) => order.get(a)! - order.get(b)!);
      }
      return;
    }
    case "addColumn":
      if (doc.columns.some((c) => c.id === edit.column.id)) throw new EditError("That column exists already");
      doc.columns.push(edit.column);
      return;
    case "editColumn": {
      const column = doc.columns.find((c) => c.id === edit.columnId) as ColumnDefinition | undefined;
      if (!column) throw new EditError(`No column ${edit.columnId}`);
      const { name, type, formula, drives, hidden } = edit.changes;
      const wasComputed = column.formula !== undefined;
      const fromType = column.type;
      if (name !== undefined) column.name = name;
      if (type !== undefined) column.type = type;
      if (formula !== undefined) {
        if (formula === null || formula.trim() === "") delete column.formula;
        else column.formula = formula;
      }
      if (hidden !== undefined) {
        if (hidden) column.hidden = true;
        else delete column.hidden;
      }
      // Text and dates are never computed; only a computed column drives.
      if (column.type === "text" || column.type === "date") delete column.formula;
      if (drives) {
        // Checked before any other column gives the field up.
        if (column.formula === undefined) throw new EditError("Only a column with a formula can set a line's quantity or price");
      }
      if (drives !== undefined) {
        if (drives === null) delete column.drives;
        else {
          // One column per field: the field moves to this one.
          for (const other of doc.columns) if (other.drives === drives) delete other.drives;
          column.drives = drives;
        }
      }
      if (column.formula === undefined) delete column.drives;
      // The cells follow: a computed column stores none; a new type keeps what still means the same.
      const computed = column.formula !== undefined;
      if (computed || wasComputed || column.type !== fromType) {
        for (const line of doc.lines) {
          const cell = line.custom[column.id];
          if (cell === undefined) continue;
          const kept = computed ? undefined : convertCell(cell, fromType, column.type, doc.currency as CurrencyCode);
          if (kept === undefined) delete line.custom[column.id];
          else line.custom[column.id] = kept;
        }
      }
      return;
    }
    case "removeColumn": {
      const i = doc.columns.findIndex((c) => c.id === edit.columnId);
      if (i < 0) throw new EditError(`No column ${edit.columnId}`);
      doc.columns.splice(i, 1);
      for (const line of doc.lines) delete line.custom[edit.columnId];
      return;
    }
  }
}
