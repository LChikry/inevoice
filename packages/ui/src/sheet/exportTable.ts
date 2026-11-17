import { computedCells, formatAmount, type CurrencyCode, type Document, type DocumentTotals, type Line } from "@inevoice/core";
import type { CsvCell } from "@inevoice/formats/table";
import { STATUS_LABEL, type RegisterRow } from "../app/register";
import type { SheetColumn } from "./columns";

/**
 * **What a CSV export holds** (task SV4): the register's rows as shown
 * (filtered and sorted), and a document's lines as the Sheet view shows them.
 * Numbers are written as numbers (the file's layout gives them its decimal
 * mark), never with grouping; amounts as decimals in their currency, which a
 * heading names; dates as ISO dates, which every spreadsheet reads as dates.
 */

/** Minor units as a plain decimal: `-123456` EUR → `"-1234.56"`. */
export function amountNumber(minor: number, currency: string): { num: string } {
  return { num: formatAmount(minor, currency as CurrencyCode).replace(/,/g, "").replace("−", "-") };
}

export function registerTable(rows: readonly RegisterRow[]): CsvCell[][] {
  const head = ["Number", "Type", "State", "Client", "Issue date", "Due date", "Currency", "Total", "Paid", "Balance due", "First item"];
  return [
    head,
    ...rows.map((r): CsvCell[] => {
      const d = r.doc;
      return [
        d.number ?? "",
        d.kind === "creditNote" ? "Credit note" : "Invoice",
        STATUS_LABEL[r.status],
        r.client,
        d.issueDate,
        d.dueDate ?? "",
        d.currency,
        amountNumber(d.total, d.currency),
        amountNumber(d.paid, d.currency),
        amountNumber(r.balance, d.currency),
        d.firstLine ?? "",
      ];
    }),
  ];
}

/** A document's lines, one column per Sheet view column. */
export function linesTable(doc: Pick<Document, "currency" | "columns">, lines: readonly Line[], totals: DocumentTotals, columns: readonly SheetColumn[]): CsvCell[][] {
  const currency = doc.currency;
  const typeOf = new Map(doc.columns.map((c) => [`custom:${c.id}`, c]));
  const moneyColumn = (c: SheetColumn) => c.id === "unitPrice" || c.id === "amount" || typeOf.get(c.id)?.type === "money";
  const head = columns.map((c) => (moneyColumn(c) ? `${c.label} (${currency})` : c.label));
  const body = lines.map((line, i): CsvCell[] => {
    let computed: ReturnType<typeof computedCells> | undefined;
    return columns.map((c): CsvCell => {
      switch (c.id) {
        case "title":
          return line.title;
        case "description":
          return line.description ?? "";
        case "quantity":
          return { num: line.quantity };
        case "unit":
          return c.show(line, i);
        case "unitPrice":
          return amountNumber(line.unitPrice, currency);
        case "tax":
          return { num: line.tax.rate };
        case "amount":
          return amountNumber(totals.lines[i]?.amount ?? 0, currency);
      }
      const def = typeOf.get(c.id);
      if (!def) return c.show(line, i);
      let value: unknown;
      if (def.formula !== undefined) {
        computed ??= computedCells(doc, line);
        const cell = computed.get(def.id);
        if (!cell) return "";
        if (!cell.ok) return cell.error.error;
        value = cell.value;
      } else value = line.custom[def.id];
      if (value === undefined || value === null || value === "") return "";
      switch (def.type) {
        case "number":
        case "percent":
          return typeof value === "string" ? { num: value } : "";
        case "money":
          return typeof value === "number" ? amountNumber(value, currency) : "";
        case "duration":
        case "date":
        case "text":
          return c.show(line, i);
      }
    });
  });
  return [head, ...body];
}
