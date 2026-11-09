import type { CurrencyCode } from "../record/currency";
import { currencyExponent } from "../record/currency";
import { QuantitySchema } from "../record/decimal";
import type { CellValue, ColumnDefinition, Line } from "../record/line";
import { evaluate, fromDecimal, parseFormula, rational, toDecimal, toMinor, toSeconds, type FormulaResult, type Lookup } from "./formula";

/**
 * Formulas on a document's lines (task SV2): what each computed column's
 * cell is on a line, and the line fields such a column drives.
 *
 * A formula sees the line's own `quantity`, `price` (the unit price) and
 * `amount` (quantity × price, before the document's discount), and each
 * custom column by name, as a number: money in the document's currency
 * units (`45.50`), a duration in hours, an empty cell as 0. Text and date
 * cells give `#VALUE!`; another computed column is computed first, and a
 * column that comes back to itself gives `#CYCLE!`.
 */

type Doc = { columns: readonly ColumnDefinition[]; currency: CurrencyCode | string };

/** A computed cell: its value as the column stores values, or its error. */
export type ComputedCell = { ok: true; value: CellValue; exact: FormulaResult & { ok: true } } | { ok: false; error: FormulaResult & { ok: false } };

/** A document shaped enough to compute on (the functions take anything and never throw). */
function isShaped(doc: unknown): doc is Doc {
  return typeof doc === "object" && doc !== null && Array.isArray((doc as Doc).columns) && (doc as Doc).columns.every((c) => typeof c === "object" && c !== null && typeof c.name === "string");
}

function exponentOf(doc: Doc): number {
  return currencyExponent(doc.currency as CurrencyCode) ?? 2;
}

/** Every computed column's cell on `line`, by column id. Never throws. */
export function computedCells(doc: Doc, line: Line): Map<string, ComputedCell> {
  const out = new Map<string, ComputedCell>();
  if (!isShaped(doc) || !line || typeof line !== "object" || typeof line.custom !== "object" || line.custom === null) return out;
  const exp = exponentOf(doc);
  const byName = new Map<string, ColumnDefinition>();
  for (const c of doc.columns) if (c.name.trim()) byName.set(c.name.trim().toLowerCase(), c);
  const parsed = new Map(doc.columns.filter((c) => c.formula !== undefined).map((c) => [c.id, parseFormula(c.formula)]));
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
    switch (c.type) {
      case "number":
      case "percent": {
        const v = typeof cell === "string" ? fromDecimal(cell) : undefined;
        return v ? { ok: true, value: v } : { ok: false, error: "#VALUE!", detail: `“${c.name}” is not a number` };
      }
      case "money":
        return typeof cell === "number" ? { ok: true, value: rational(BigInt(cell), 10n ** BigInt(exp)) } : { ok: false, error: "#VALUE!", detail: `“${c.name}” is not an amount` };
      case "duration":
        return typeof cell === "number" ? { ok: true, value: rational(BigInt(cell), 3600n) } : { ok: false, error: "#VALUE!", detail: `“${c.name}” is not a duration` };
      default:
        return { ok: false, error: "#VALUE!", detail: `“${c.name}” holds ${c.type}, not a number` };
    }
  };

  const lookup: Lookup = (name) => {
    const quantity = fromDecimal(line.quantity) ?? rational(0n);
    const price = rational(BigInt(line.unitPrice), 10n ** BigInt(exp));
    if (name === "quantity" || name === "qty") return { ok: true, value: quantity };
    if (name === "price" || name === "unitprice") return { ok: true, value: price };
    if (name === "amount") return { ok: true, value: rational(quantity.n * price.n, quantity.d * price.d) };
    const column = byName.get(name);
    return column ? valueOf(column) : { ok: false, error: "#REF!", detail: `there is no column “${name}”` };
  };

  for (const c of doc.columns) {
    if (c.formula === undefined) continue;
    const r = valueOf(c);
    if (!r.ok) {
      out.set(c.id, { ok: false, error: r });
      continue;
    }
    const stored = storedAs(c, r.value, exp);
    out.set(c.id, stored === undefined ? { ok: false, error: { ok: false, error: "#VALUE!", detail: "out of range for this column" } } : { ok: true, value: stored, exact: r });
  }
  return out;
}

function storedAs(c: ColumnDefinition, v: { n: bigint; d: bigint }, exp: number): CellValue | undefined {
  const value = rational(v.n, v.d);
  switch (c.type) {
    case "number":
      return toDecimal(value, 6);
    case "percent":
      return toDecimal(value, 4);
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

/**
 * Writes what driving columns compute into their lines' fields, in place
 * (an immer draft, or a copy): `quantity` as a decimal of up to 6 places,
 * never negative; `unitPrice` in minor units. A line where the formula
 * gives an error, or a value its field cannot hold, keeps its field — the
 * cell shows the error. Returns the lines it could not set, for a message.
 */
export function applyDrivenFields(doc: Doc & { lines: Line[] }): Array<{ lineId: string; column: string; reason: string }> {
  if (!isShaped(doc) || !Array.isArray(doc.lines)) return [];
  const driving = doc.columns.filter((c) => c.drives !== undefined && c.formula !== undefined);
  if (driving.length === 0) return [];
  const exp = exponentOf(doc);
  const problems: Array<{ lineId: string; column: string; reason: string }> = [];
  for (const line of doc.lines) {
    const cells = computedCells(doc, line);
    for (const c of driving) {
      const cell = cells.get(c.id);
      if (!cell || !cell.ok) {
        problems.push({ lineId: line.id, column: c.name, reason: cell && !cell.ok ? cell.error.error : "not computed" });
        continue;
      }
      const v = cell.exact.value;
      if (c.drives === "quantity") {
        const q = toDecimal(v, 6);
        if (q.startsWith("-")) problems.push({ lineId: line.id, column: c.name, reason: "a quantity cannot be negative" });
        else if (!QuantitySchema.safeParse(q).success) problems.push({ lineId: line.id, column: c.name, reason: "too large for a quantity" });
        else line.quantity = q;
      } else {
        const m = toMinor(v, exp);
        if (Number.isSafeInteger(m) && Math.abs(m) <= 10 ** 15) line.unitPrice = m;
        else problems.push({ lineId: line.id, column: c.name, reason: "out of range for a price" });
      }
    }
  }
  return problems;
}
