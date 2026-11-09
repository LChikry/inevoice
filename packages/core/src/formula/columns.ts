import type { CurrencyCode } from "../record/currency";
import { currencyExponent } from "../record/currency";
import { QuantitySchema } from "../record/decimal";
import { cellValueProblem, type CellValue, type ColumnDefinition, type ColumnType, type Line } from "../record/line";
import { formatAmount, parseAmount, parseDecimal } from "../format/format";
import { evaluate, fromDecimal, parseFormula, rational, toDecimal, toMinor, toSeconds, type Formula, type FormulaResult, type Lookup, type Rational } from "./formula";

/**
 * Formulas on a document's lines (task SV2): what each computed column's
 * cell is on a line, and the line fields such a column drives.
 *
 * A formula sees each custom column by name, and the line's own `quantity`,
 * `price` (the unit price) and `amount` (quantity × price, before the
 * document's discount) — a column of the same name wins, so a column called
 * "Price" is the column. Values are numbers: money in the document's
 * currency units (`45.50`), a duration in hours, a percentage as a fraction
 * (20 % is 0.2, as in a spreadsheet), an empty cell as 0. Text and date
 * cells give `#VALUE!`; another computed column is computed first, and a
 * column that comes back to itself gives `#CYCLE!`.
 */

type Doc = { columns: readonly ColumnDefinition[]; currency: CurrencyCode | string };

/** A computed cell: its value as the column stores values, or its error. */
export type ComputedCell = { ok: true; value: CellValue; exact: FormulaResult & { ok: true } } | { ok: false; error: FormulaResult & { ok: false } };

/** A document's formulas, read once: what every line's computation shares. */
interface Compiled {
  columns: readonly ColumnDefinition[];
  byName: Map<string, ColumnDefinition>;
  parsed: Map<string, Formula>;
  /** For each computed column, the typed columns it reads (directly or through other computed ones). */
  inputs: Map<string, string[]>;
}

/** A document shaped enough to compute on (the functions take anything and never throw). */
function isShaped(doc: unknown): doc is Doc {
  return typeof doc === "object" && doc !== null && Array.isArray((doc as Doc).columns) && (doc as Doc).columns.every((c) => typeof c === "object" && c !== null && typeof c.name === "string");
}

function exponentOf(doc: Doc): number {
  return currencyExponent(doc.currency as CurrencyCode) ?? 2;
}

/** A column's name as a formula refers to it. */
const key = (name: string) => name.trim().toLowerCase();

function compile(columns: readonly ColumnDefinition[]): Compiled {
  const byName = new Map<string, ColumnDefinition>();
  // Names are unique (the document schema says so); were they not, the first wins.
  for (const c of columns) if (key(c.name) && !byName.has(key(c.name))) byName.set(key(c.name), c);
  const parsed = new Map(columns.filter((c) => c.formula !== undefined).map((c) => [c.id, parseFormula(c.formula)]));
  const inputs = new Map<string, string[]>();
  for (const c of columns) {
    if (c.formula === undefined) continue;
    const out = new Set<string>();
    const seen = new Set<string>();
    const walk = (col: ColumnDefinition) => {
      if (seen.has(col.id)) return;
      seen.add(col.id);
      const f = parsed.get(col.id);
      if (!f?.ok) return;
      for (const ref of f.refs) {
        const r = byName.get(ref);
        if (!r) continue;
        if (r.formula !== undefined) walk(r);
        else out.add(r.id);
      }
    };
    walk(c);
    inputs.set(c.id, [...out]);
  }
  return { columns, byName, parsed, inputs };
}

/**
 * Compiled formulas by what the columns say (ids, names, types, formulas,
 * drives), so a thousand lines — or a thousand renders — parse each formula
 * once. Keyed by content, not by the array: records reach the views as
 * copies, and a draft's columns change in place. A compiled entry holds
 * plain copies of the columns, never the caller's objects.
 */
const compiledCache = new Map<string, Compiled>();
function compiledFor(columns: readonly ColumnDefinition[]): Compiled {
  const sig = columns.map((c) => [c.id, c.name, c.type, c.formula ?? "", c.drives ?? ""].join("\u0000")).join("\u0001");
  let c = compiledCache.get(sig);
  if (!c) {
    c = compile(columns.map((col) => ({ ...col })));
    if (compiledCache.size >= 16) compiledCache.delete(compiledCache.keys().next().value!);
    compiledCache.set(sig, c);
  }
  return c;
}

/** A numeric cell as a number: money in currency units, a duration in hours, a percentage as points (20) or a fraction (0.2). */
function asNumber(type: ColumnType, value: CellValue, exp: number, percentAsFraction: boolean): Rational | undefined {
  switch (type) {
    case "number":
      return typeof value === "string" ? fromDecimal(value) : undefined;
    case "percent": {
      const v = typeof value === "string" ? fromDecimal(value) : undefined;
      return v && percentAsFraction ? rational(v.n, v.d * 100n) : v;
    }
    case "money":
      return typeof value === "number" && Number.isSafeInteger(value) ? rational(BigInt(value), 10n ** BigInt(exp)) : undefined;
    case "duration":
      return typeof value === "number" && Number.isSafeInteger(value) ? rational(BigInt(value), 3600n) : undefined;
    default:
      return undefined;
  }
}

/** A number as a cell of `type` (the inverse of `asNumber`); `undefined` when the column cannot hold it. */
function storedAs(type: ColumnType, v: Rational, exp: number, percentAsFraction: boolean): CellValue | undefined {
  const value = rational(v.n, v.d);
  switch (type) {
    case "number":
      return toDecimal(value, 6);
    case "percent":
      return toDecimal(percentAsFraction ? rational(value.n * 100n, value.d) : value, 4);
    case "money": {
      const m = toMinor(value, exp);
      return Number.isSafeInteger(m) && Math.abs(m) <= 10 ** 15 ? m : undefined;
    }
    case "duration": {
      const s = toSeconds(value);
      return Number.isSafeInteger(s) && s >= 0 && s <= 10 ** 12 ? s : undefined;
    }
    default:
      return undefined;
  }
}

/** Why a driving column's value cannot go into the field it sets, if it cannot. */
function drivenProblem(drives: "quantity" | "unitPrice", v: Rational, exp: number): string | undefined {
  if (drives === "quantity") {
    const q = toDecimal(v, 6);
    if (q.startsWith("-")) return "a quantity cannot be negative";
    return QuantitySchema.safeParse(q).success ? undefined : "too large for a quantity";
  }
  const m = toMinor(v, exp);
  return Number.isSafeInteger(m) && Math.abs(m) <= 10 ** 15 ? undefined : "out of range for a price";
}

function cellsOn(compiled: Compiled, exp: number, line: Line): Map<string, ComputedCell> {
  const out = new Map<string, ComputedCell>();
  const { columns, byName, parsed, inputs } = compiled;
  const results = new Map<string, FormulaResult>();
  const visiting = new Set<string>();

  const valueOf = (c: ColumnDefinition): FormulaResult => {
    if (c.formula !== undefined) {
      const done = results.get(c.id);
      if (done) return done;
      if (visiting.has(c.id)) return { ok: false, error: "#CYCLE!", detail: `“${c.name}” depends on itself` };
      visiting.add(c.id);
      const r = evaluate(parsed.get(c.id)!, lookup);
      visiting.delete(c.id);
      results.set(c.id, r);
      return r;
    }
    const cell = line.custom[c.id];
    if (cell === undefined || cell === "") return { ok: true, value: rational(0n) };
    if (c.type === "text" || c.type === "date") return { ok: false, error: "#VALUE!", detail: `“${c.name}” holds ${c.type === "text" ? "text" : "a date"}, not a number` };
    const v = asNumber(c.type, cell, exp, true);
    return v ? { ok: true, value: v } : { ok: false, error: "#VALUE!", detail: `“${c.name}” does not hold a ${c.type === "money" ? "an amount" : c.type}` };
  };

  const lookup: Lookup = (name) => {
    const column = byName.get(name);
    if (column) return valueOf(column);
    const quantity = fromDecimal(line.quantity) ?? rational(0n);
    const price = rational(BigInt(Number.isSafeInteger(line.unitPrice) ? line.unitPrice : 0), 10n ** BigInt(exp));
    if (name === "quantity" || name === "qty") return { ok: true, value: quantity };
    if (name === "price" || name === "unitprice") return { ok: true, value: price };
    if (name === "amount") return { ok: true, value: rational(quantity.n * price.n, quantity.d * price.d) };
    return { ok: false, error: "#REF!", detail: `there is no column “${name}”` };
  };

  const empty = (id: string) => line.custom[id] === undefined || line.custom[id] === "";
  for (const c of columns) {
    if (c.formula === undefined) continue;
    // Nothing to compute from: the cell is blank (and drives nothing), not 0.
    const from = inputs.get(c.id) ?? [];
    if (from.length > 0 && from.every(empty)) continue;
    const r = valueOf(c);
    if (!r.ok) {
      out.set(c.id, { ok: false, error: r });
      continue;
    }
    // A column that sets a field shows an error, not a value, where the field cannot take it.
    const refused = c.drives ? drivenProblem(c.drives, r.value, exp) : undefined;
    if (refused) {
      out.set(c.id, { ok: false, error: { ok: false, error: "#VALUE!", detail: refused } });
      continue;
    }
    const stored = storedAs(c.type, r.value, exp, true);
    out.set(c.id, stored === undefined ? { ok: false, error: { ok: false, error: "#VALUE!", detail: "out of range for this column" } } : { ok: true, value: stored, exact: r });
  }
  return out;
}

/**
 * Every computed column's cell on `line`, by column id. A column whose
 * formula reads typed columns, none of them filled in on this line, has no
 * cell here (blank, not 0). A column that sets a line's field gives an
 * error where the field cannot take its value (a negative quantity).
 * Never throws.
 */
export function computedCells(doc: Doc, line: Line): Map<string, ComputedCell> {
  if (!isShaped(doc) || !line || typeof line !== "object" || typeof line.custom !== "object" || line.custom === null) return new Map();
  return cellsOn(compiledFor(doc.columns), exponentOf(doc), line);
}

/** A problem a computed column has on a line: a driven field it cannot set, or an error the page would print blank. */
export interface ColumnProblem {
  lineId: string;
  /** The line's position, from 0. */
  index: number;
  columnId: string;
  column: string;
  /** The error code and why (`#REF! there is no column “rate”`). */
  reason: string;
  /** The field it could not set, for a driving column. */
  drives?: "quantity" | "unitPrice";
}

/**
 * Writes what driving columns compute into their lines' fields, in place
 * (an immer draft, or a copy): `quantity` as a decimal of up to 6 places,
 * `unitPrice` in minor units. A line where the formula gives an error — or a
 * value its field cannot hold, which `computedCells` turns into one — keeps
 * its field, and the cell shows the error; so does a line where every typed
 * cell the formula reads is empty, without one. Returns the lines it could
 * not set (issuing refuses a document that has any). Never throws.
 */
export function applyDrivenFields(doc: Doc & { lines: Line[] }): ColumnProblem[] {
  if (!isShaped(doc) || !Array.isArray(doc.lines)) return [];
  const driving = doc.columns.filter((c) => c.drives !== undefined && c.formula !== undefined);
  if (driving.length === 0) return [];
  const exp = exponentOf(doc);
  const compiled = compiledFor(doc.columns);
  const problems: ColumnProblem[] = [];
  doc.lines.forEach((line, index) => {
    if (!line || typeof line.custom !== "object" || line.custom === null) return;
    const cells = cellsOn(compiled, exp, line);
    for (const c of driving) {
      const cell = cells.get(c.id);
      if (!cell) continue;
      if (!cell.ok) {
        problems.push({ lineId: line.id, index, columnId: c.id, column: c.name, reason: `${cell.error.error} ${cell.error.detail}`, drives: c.drives! });
        continue;
      }
      const v = cell.exact.value;
      if (c.drives === "quantity") line.quantity = toDecimal(v, 6);
      else line.unitPrice = toMinor(v, exp);
    }
  });
  return problems;
}

/**
 * Every computed cell in error that matters to what a document says: a
 * driving column's (its field kept an older value) and a printed column's
 * (the page would print it blank). Issuing refuses a document with any.
 * Never throws.
 */
export function columnProblems(doc: Doc & { lines: readonly Line[] }): ColumnProblem[] {
  if (!isShaped(doc) || !Array.isArray(doc.lines)) return [];
  const watched = doc.columns.filter((c) => c.formula !== undefined && (c.drives !== undefined || !c.hidden));
  if (watched.length === 0) return [];
  const compiled = compiledFor(doc.columns);
  const exp = exponentOf(doc);
  const problems: ColumnProblem[] = [];
  doc.lines.forEach((line, index) => {
    if (!line || typeof line.custom !== "object" || line.custom === null) return;
    const cells = cellsOn(compiled, exp, line);
    for (const c of watched) {
      const cell = cells.get(c.id);
      if (cell && !cell.ok) {
        problems.push({ lineId: line.id, index, columnId: c.id, column: c.name, reason: `${cell.error.error} ${cell.error.detail}`, ...(c.drives ? { drives: c.drives } : {}) });
      }
    }
  });
  return problems;
}

/** A duration in seconds as `h:mm`, as the app shows one. */
const hoursMinutes = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;

/**
 * A cell kept through a change of its column's type, when its meaning
 * survives: between numbers by value — an amount of 45.50 becomes the
 * number 45.5, 1.5 becomes the duration 1:30, a percentage keeps its points
 * (20 % → 20) — to text as the app shows it ("45.50", "20%", "1:30"), and
 * from text the app would read as the new type ("12,5", "€ 45.50", "1:45").
 * Anything else (a date to a number, words to an amount) is `undefined`:
 * the cell is dropped, and the change, being one undo step, can be taken
 * back. Never throws.
 */
export function convertCell(value: CellValue, from: ColumnType, to: ColumnType, currency: CurrencyCode | string): CellValue | undefined {
  const exp = currencyExponent(currency as CurrencyCode) ?? 2;
  const valid = (v: CellValue | undefined) => (v !== undefined && cellValueProblem(to, v) === undefined ? v : undefined);
  if (from === to) return valid(value);
  if (to === "text") {
    if (from === "money") return typeof value === "number" && Number.isSafeInteger(value) ? valid(formatAmount(value, currency as CurrencyCode).replace(/−/g, "-")) : undefined;
    if (from === "duration") return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? valid(hoursMinutes(value)) : undefined;
    if (from === "percent") return typeof value === "string" ? valid(`${value}%`) : undefined;
    return typeof value === "string" ? valid(value) : undefined;
  }
  if (from === "text") {
    if (typeof value !== "string") return undefined;
    const t = value.trim();
    switch (to) {
      case "date":
        return valid(t);
      case "money":
        return valid(parseAmount(t, currency as CurrencyCode));
      case "duration": {
        const hm = /^(\d+):([0-5]\d)$/.exec(t);
        if (hm) return valid(Number(hm[1]) * 3600 + Number(hm[2]) * 60);
        const d = parseDecimal(t);
        const n = d === undefined ? undefined : fromDecimal(d);
        return n ? valid(storedAs(to, n, exp, false)) : undefined;
      }
      default:
        return valid(parseDecimal(t.replace(/%$/, ""), { signed: true }));
    }
  }
  const n = asNumber(from, value, exp, false);
  return n ? valid(storedAs(to, n, exp, false)) : undefined;
}
