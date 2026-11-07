import {
  formatMoney,
  UNIT_CODES,
  unitLabel,
  type CurrencyCode,
  type DocumentTotals,
  type Document,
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
  edit?: {
    path: PathStep[];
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
  const cols: SheetColumn[] = [
    {
      id: "title",
      label: "Item",
      width: 260,
      align: "left",
      show: (l) => l.title,
      edit: { path: ["title"], get: (l) => l.title, read: (t) => text.read(t), text: (l) => l.title, cleared: "" },
    },
    {
      id: "description",
      label: "Description",
      width: 220,
      align: "left",
      show: (l) => (l.description ?? "").replace(/\s*\n\s*/g, " ⏎ "),
      edit: {
        path: ["description"],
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
      edit: { path: ["quantity"], get: (l) => l.quantity, read: (t) => quantity.read(t), text: (l) => quantity.show(l.quantity), cleared: "0" },
    },
    {
      id: "unit",
      label: "Unit",
      width: 80,
      align: "left",
      show: (l) => unitLabel(l.unit, language) || l.unit,
      edit: { path: ["unit"], get: (l) => l.unit, read: (t) => readUnit(t, language), text: (l) => unitLabel(l.unit, language) || l.unit, cleared: "C62" },
    },
    {
      id: "unitPrice",
      label: "Unit price",
      width: 110,
      align: "right",
      show: (l) => money.show(l.unitPrice),
      edit: { path: ["unitPrice"], get: (l) => l.unitPrice, read: (t) => money.read(t), text: (l) => money.show(l.unitPrice), cleared: 0 },
    },
    {
      id: "tax",
      label: "Tax %",
      width: 70,
      align: "right",
      show: (l) => percent.show(l.tax.rate),
      edit: { path: ["tax", "rate"], get: (l) => l.tax.rate, read: (t) => percent.read(t), text: (l) => percent.show(l.tax.rate), cleared: "0" },
    },
  ];
  for (const c of doc.columns) {
    const custom = field("custom", { columnType: c.type } as Partial<FieldTarget>);
    cols.push({
      id: `custom:${c.id}`,
      label: c.name,
      width: 110,
      align: c.type === "text" || c.type === "date" ? "left" : "right",
      show: (l) => custom.show(l.custom[c.id] ?? null),
      edit: {
        path: ["custom", c.id],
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

