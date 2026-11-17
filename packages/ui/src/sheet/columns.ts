import {
  computedCells,
  formatMoney,
  UNIT_CODES,
  unitLabel,
  type CurrencyCode,
  type DocumentTotals,
  type Document,
  type ComputedCell,
  type Language,
  type Line,
  type UnitCode,
} from "@inevoice/core";
import type { FieldTarget } from "@inevoice/document";
import type { PathStep } from "@inevoice/engine";
import { codec } from "../page/codec";

/**
 * The Sheet view's columns for a document's lines: what each shows, and how
 * it is edited — the path of the value within a line, how text becomes a
 * value (the Page view's codecs, so "1,234.50" means the same in both), and
 * what clearing it leaves. A column without `edit` is computed (Amount).
 */
export interface SheetColumn {
  id: string;
  label: string;
  width: number;
  align: "left" | "right";
  /** The text the cell shows (and copies). */
  show: (line: Line, index: number) => string;
  /** Why the column cannot be typed in (computed, or set by a formula), for its header and the status line. */
  note?: string;
  /** Why this column's cell on `line` cannot be typed in (a formula sets it there), if it cannot. */
  locked?: (line: Line) => string | undefined;
  /** A computed cell's error on `line` (`#REF!: there is no column “rate”`), if it has one. */
  error?: (line: Line) => string | undefined;
  edit?: {
    path: PathStep[];
    /**
     * What the cell holds, for text from elsewhere (a paste, an imported
     * file) whose numbers and dates are written the way that file's locale
     * writes them: those are made canonical before `read`.
     */
    kind: "text" | "number" | "date" | "duration" | "unit";
    /** The stored value at `path` in `line`. */
    get: (line: Line) => unknown;
    /** The value typed or pasted text means, or `undefined` when it is none (the cell keeps its value). */
    read: (text: string) => unknown | undefined;
    /** The text an editor opens with. */
    text: (line: Line) => string;
    /** What Delete leaves: a value, or `undefined` to remove the key. */
    cleared: unknown | undefined;
  };
}

type Doc = Pick<Document, "currency" | "language" | "columns">;

export function sheetColumns(doc: Doc, totals: DocumentTotals): SheetColumn[] {
  const currency = doc.currency as CurrencyCode;
  const language = doc.language as Language;
  const field = (type: FieldTarget["type"], extra: Partial<FieldTarget> = {}) =>
    codec({ path: [], type, value: undefined, ...extra } as FieldTarget, currency);
  const text = field("text");
  const quantity = field("quantity");
  const money = field("money");
  const percent = field("percent");
  // Computed cells, once per line object for as long as these columns last
  // (one document value: `sheetColumns` is made again when the document changes).
  const computed = new WeakMap<Line, Map<string, ComputedCell>>();
  const cellsOf = (l: Line) => {
    let m = computed.get(l);
    if (!m) computed.set(l, (m = computedCells(doc, l)));
    return m;
  };
  const driver = (field: "quantity" | "unitPrice") => doc.columns.find((c) => c.drives === field && c.formula !== undefined);
  /** On the lines where the driving column has a value, it sets the field; elsewhere the field is typed. */
  const drivenBy = (field: "quantity" | "unitPrice"): Pick<SheetColumn, "note" | "locked"> => {
    const c = driver(field);
    if (!c) return {};
    const note = `Set by the column “${c.name || "Untitled"}”`;
    return { note: `${note} where it has a value`, locked: (l) => (cellsOf(l).has(c.id) ? note : undefined) };
  };
  const cols: SheetColumn[] = [
    {
      id: "title",
      label: "Item",
      width: 260,
      align: "left",
      show: (l) => l.title,
      edit: { path: ["title"], kind: "text", get: (l) => l.title, read: (t) => text.read(t), text: (l) => l.title, cleared: "" },
    },
    {
      id: "description",
      label: "Description",
      width: 220,
      align: "left",
      show: (l) => (l.description ?? "").replace(/\s*\n\s*/g, " ⏎ "),
      edit: {
        path: ["description"],
        kind: "text",
        get: (l) => l.description,
        read: (t) => (t.trim() === "" ? null : t),
        text: (l) => l.description ?? "",
        cleared: undefined,
      },
    },
    {
      id: "quantity",
      label: "Qty",
      width: 70,
      align: "right",
      show: (l) => quantity.show(l.quantity),
      ...drivenBy("quantity"),
      edit: { path: ["quantity"], kind: "number", get: (l) => l.quantity, read: (t) => quantity.read(t), text: (l) => quantity.show(l.quantity), cleared: "0" },
    },
    {
      id: "unit",
      label: "Unit",
      width: 80,
      align: "left",
      show: (l) => unitLabel(l.unit, language) || l.unit,
      edit: { path: ["unit"], kind: "unit", get: (l) => l.unit, read: (t) => readUnit(t, language), text: (l) => unitLabel(l.unit, language) || l.unit, cleared: "C62" },
    },
    {
      id: "unitPrice",
      label: "Unit price",
      width: 110,
      align: "right",
      show: (l) => money.show(l.unitPrice),
      ...drivenBy("unitPrice"),
      edit: { path: ["unitPrice"], kind: "number", get: (l) => l.unitPrice, read: (t) => money.read(t), text: (l) => money.show(l.unitPrice), cleared: 0 },
    },
    {
      id: "tax",
      label: "Tax %",
      width: 70,
      align: "right",
      show: (l) => percent.show(l.tax.rate),
      edit: { path: ["tax", "rate"], kind: "number", get: (l) => l.tax.rate, read: (t) => percent.read(t), text: (l) => percent.show(l.tax.rate), cleared: "0" },
    },
  ];
  for (const c of doc.columns) {
    const custom = field("custom", { columnType: c.type } as Partial<FieldTarget>);
    const label = c.name || "Untitled";
    const align = c.type === "text" || c.type === "date" ? "left" : "right";
    if (c.formula !== undefined) {
      // Computed: never typed in, never stored — its value, or its error, on each line.
      cols.push({
        id: `custom:${c.id}`,
        label,
        width: 110,
        align,
        note: `Computed: ${c.formula}`,
        show: (l) => {
          const cell = cellsOf(l).get(c.id);
          return cell === undefined ? "" : cell.ok ? custom.show(cell.value) : cell.error.error;
        },
        error: (l) => {
          const cell = cellsOf(l).get(c.id);
          return cell && !cell.ok ? `${cell.error.error} ${cell.error.detail}` : undefined;
        },
      });
      continue;
    }
    cols.push({
      id: `custom:${c.id}`,
      label,
      width: 110,
      align,
      show: (l) => custom.show(l.custom[c.id] ?? null),
      edit: {
        path: ["custom", c.id],
        kind: c.type === "text" ? "text" : c.type === "date" ? "date" : c.type === "duration" ? "duration" : "number",
        get: (l) => l.custom[c.id],
        read: (t) => custom.read(t),
        text: (l) => custom.show(l.custom[c.id] ?? null),
        cleared: undefined,
      },
    });
  }
  cols.push({
    id: "amount",
    label: "Amount",
    width: 120,
    align: "right",
    note: "Computed: quantity × unit price",
    show: (_l, i) => formatMoney(totals.lines[i]?.amount ?? 0, currency),
  });
  return cols;
}

/** A unit from what was typed: its code (`HUR`) or its label in either language (`h`, `jour`). */
export function readUnit(text: string, language: Language): UnitCode | undefined {
  const t = text.trim();
  if (t === "") return "C62";
  const upper = t.toUpperCase();
  const byCode = UNIT_CODES.find((u) => u === upper);
  if (byCode) return byCode;
  const lower = t.toLowerCase();
  for (const lang of [language, language === "fr" ? "en" : "fr"] as Language[]) {
    const found = UNIT_CODES.find((u) => unitLabel(u, lang).toLowerCase() === lower);
    if (found) return found;
  }
  return undefined;
}

